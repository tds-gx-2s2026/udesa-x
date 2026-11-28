import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { RequestHandler } from 'express';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { AuthenticationError } from '../../src/auth.js';
import { assistantProxy } from '../../src/assistant-proxy.js';
import type { ServiceName } from '../../src/routes.js';

// Feedback 👍/👎 del asistente (#323): ruta autenticada, sin cuota, validada antes del proxy.
const subject = '11111111-1111-4111-8111-111111111111';
const env = { JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test' };
const enabled = () => loadConfig({ ...env, ASSISTANT_ENABLED: 'true', ASSISTANT_REDIS_URL: 'redis://localhost:16379' });
const consultaId = `${'ab'.repeat(16)}.explorar.${'A_b-'.repeat(8)}`;
const valid = { consulta_id: consultaId, valor: 'positivo' };
afterEach(() => vi.restoreAllMocks());

function setup(ai?: RequestHandler) {
  const consume = vi.fn().mockResolvedValue({ allowed: true, retryAfter: 3600 });
  const called = vi.fn();
  const handler: RequestHandler = (req, res) => { called(req.url, req.body); res.status(204).end(); };
  const proxies = Object.fromEntries(['identity', 'post', 'social', 'notification', 'messaging', 'ai']
    .map((name) => [name, name === 'ai' && ai ? ai : handler])) as Record<ServiceName, RequestHandler>;
  const authenticate = vi.fn().mockResolvedValue(subject);
  const app = createApp(enabled(), { proxies, authenticate, assistantQuota: { consume, close: vi.fn() } });
  return { app, consume, called, authenticate };
}

describe('POST /api/ai/assistant/feedback: admisión', () => {
  it('reenvía el voto válido a ai-service sin consumir la cuota del asistente', async () => {
    const { app, consume, called } = setup();
    const response = await request(app).post('/api/ai/assistant/feedback').set('Authorization', 'Bearer jwt').send(valid);
    expect(response.status).toBe(204);
    expect(called).toHaveBeenCalledWith('/ai/assistant/feedback', valid);
    expect(consume).not.toHaveBeenCalled();
  });
  it.each([
    null, [], {}, { consulta_id: consultaId }, { valor: 'positivo' },
    { consulta_id: consultaId, valor: 'meh' }, { consulta_id: 'corto', valor: 'positivo' },
    { consulta_id: `${'ab'.repeat(16)}.publicar.${'a'.repeat(32)}`, valor: 'negativo' },
    { ...valid, extra: true }, { consulta_id: 1, valor: 'positivo' },
  ])('rechaza %j con 400 sin llamar a ai-service', async (input) => {
    const { app, called } = setup();
    const response = await request(app).post('/api/ai/assistant/feedback').set('Content-Type', 'application/json').send(JSON.stringify(input));
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Invalid assistant feedback' });
    expect(called).not.toHaveBeenCalled();
  });
  it('rechaza bodies de más de 1 KiB y JSON roto con 400', async () => {
    const { app, called } = setup();
    expect((await request(app).post('/api/ai/assistant/feedback').send({ ...valid, pad: 'x'.repeat(1100) })).status).toBe(400);
    expect((await request(app).post('/api/ai/assistant/feedback').set('Content-Type', 'application/json').send('{roto')).status).toBe(400);
    expect(called).not.toHaveBeenCalled();
  });
  it('exige sesión y responde 404 con el asistente apagado', async () => {
    const { app, authenticate, called } = setup();
    authenticate.mockRejectedValueOnce(new AuthenticationError(401));
    expect((await request(app).post('/api/ai/assistant/feedback').send(valid)).status).toBe(401);
    const disabled = createApp(loadConfig(env));
    expect((await request(disabled).post('/api/ai/assistant/feedback').send(valid)).status).toBe(404);
    expect(called).not.toHaveBeenCalled();
  });
});

describe('POST /api/ai/assistant/feedback: respuesta de ai-service', () => {
  const send = (fetcher: typeof fetch) => request(setup(assistantProxy('http://ai-service:3000', fetcher)).app)
    .post('/api/ai/assistant/feedback').set('Authorization', 'Bearer jwt').send(valid);

  it('reenvía 204 y llama al endpoint de feedback con el JWT y el body', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const response = await send(fetcher);
    expect(response.status).toBe(204);
    expect(fetcher.mock.calls[0]![0]).toBe('http://ai-service:3000/ai/assistant/feedback');
    expect(fetcher.mock.calls[0]![1].headers.authorization).toBe('Bearer jwt');
    expect(fetcher.mock.calls[0]![1].headers.accept).toBe('application/json');
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual(valid);
  });
  it.each([400, 401, 404])('reenvía el %i de ai-service con su JSON', async (status) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ error: 'Consulta no encontrada' }, { status }));
    const response = await send(fetcher);
    expect(response.status).toBe(status);
    expect(response.body).toEqual({ error: 'Consulta no encontrada' });
  });
  it('si el error no trae JSON, usa un mensaje propio; si viene vacío, sólo el status', async () => {
    expect((await send(vi.fn().mockResolvedValue(new Response('<html>', { status: 401 })))).body).toEqual({ error: 'Invalid or expired access token' });
    expect((await send(vi.fn().mockResolvedValue(new Response('[1]', { status: 404 })))).body).toEqual({ error: 'Assistant feedback rejected' });
    const empty = await send(vi.fn().mockResolvedValue(new Response('', { status: 404 })));
    expect(empty.status).toBe(404); expect(empty.text).toBe('');
  });
  it('un 5xx, una respuesta demasiado grande o una caída de ai-service dan 502', async () => {
    expect((await send(vi.fn().mockResolvedValue(new Response('x', { status: 500 })))).status).toBe(502);
    expect((await send(vi.fn().mockResolvedValue(new Response('x'.repeat(20_000), { status: 400 })))).status).toBe(502);
    expect((await send(vi.fn().mockRejectedValue(new Error('ECONNREFUSED'))))).toMatchObject({ status: 502 });
  });
});
