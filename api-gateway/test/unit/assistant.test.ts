import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { AuthenticationError } from '../../src/auth.js';
import { assistantProxy } from '../../src/assistant-proxy.js';
import type { ServiceName } from '../../src/routes.js';
import type { RequestHandler } from 'express';
const subject = '11111111-1111-4111-8111-111111111111';
const config = (verify = 'true') => loadConfig({ JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test', ASSISTANT_ENABLED: 'true', ASSISTANT_VERIFY_ENABLED: verify, ASSISTANT_REDIS_URL: 'redis://localhost:16379' });
function setup(verify = 'true') {
  const consume = vi.fn().mockResolvedValue({ allowed: true, retryAfter: 3600 });
  const close = vi.fn();
  const called = vi.fn();
  const handler: RequestHandler = (req, res) => { called(req.headers); res.end('proxied'); };
  const proxies = Object.fromEntries(['identity','post','social','notification','messaging','ai'].map((name) => [name, handler])) as Record<ServiceName, RequestHandler>;
  const authenticate = vi.fn().mockResolvedValue(subject);
  const app = createApp(config(verify), { proxies, authenticate, assistantQuota: { consume, close } });
  return { app, consume, close, called, authenticate };
}
afterEach(() => vi.restoreAllMocks());
describe('assistant admission', () => {
  it('uses the verified subject and strips forged identity headers', async () => {
    const { app, consume, called } = setup();
    expect((await request(app).post('/api/ai/assistant').set('X-User-Id','attacker').set('Authorization','Bearer jwt').send({ pregunta: 'hola' })).status).toBe(200);
    expect(consume).toHaveBeenCalledWith(subject);
    expect(called.mock.calls[0]![0]['x-user-id']).toBeUndefined();
  });
  it.each(['/api/posts/SEMANTIC-SEARCH', '/api/posts/Semantic-Search', '/api/posts/semantic-SEARCH/'])('rejects noncanonical semantic routes without proxying %s', async (path) => {
    const { app, called, consume } = setup();
    expect((await request(app).get(path + '?q=clase')).status).toBe(404);
    expect(called).not.toHaveBeenCalled(); expect(consume).not.toHaveBeenCalled();
    const disabled = createApp(loadConfig({ JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test' }));
    expect((await request(disabled).get(path + '?q=clase')).status).toBe(404);
  });
  it('returns clear 429 and Retry-After without invoking AI', async () => {
    const { app, consume, called } = setup(); consume.mockResolvedValue({ allowed: false, retryAfter: 99 });
    const response = await request(app).post('/api/ai/assistant').send({ pregunta: 'hola' });
    expect(response.status).toBe(429); expect(response.headers['retry-after']).toBe('99'); expect(called).not.toHaveBeenCalled();
  });
  it('fails closed for quota errors and missing trusted subjects', async () => {
    const { app, consume, called, authenticate } = setup(); consume.mockRejectedValue(new Error('secret redis password'));
    const response = await request(app).post('/api/ai/assistant').send({ pregunta: 'hola' });
    expect(response.status).toBe(503); expect(JSON.stringify(response.body)).not.toContain('secret');
    authenticate.mockResolvedValue(undefined);
    expect((await request(app).post('/api/ai/assistant').send({ pregunta: 'hola' })).status).toBe(503);
    expect(called).not.toHaveBeenCalled();
  });
  it('rejects revoked sessions before consuming a budget', async () => {
    const { app, authenticate, consume } = setup(); authenticate.mockRejectedValue(new AuthenticationError(401));
    expect((await request(app).post('/api/ai/assistant').send({ pregunta: 'hola' })).status).toBe(401);
    expect(consume).not.toHaveBeenCalled();
  });
  it.each([null, [], {}, { pregunta: 'h' }, { pregunta: 'hola', verification: true }, { pregunta: 'hola', post_id: '../x' }, { pregunta: 'hola', modo: 'publicar' }, { pregunta: 'hola', modo: true }])('rejects invalid input without charging a quota', async (input) => {
    const { app, consume } = setup();
    expect((await request(app).post('/api/ai/assistant').set('Content-Type','application/json').send(JSON.stringify(input))).status).toBe(400);
    expect(consume).not.toHaveBeenCalled();
  });
  it('charges the verification sub-quota only for modo verificar and forwards the mode', async () => {
    const { app, consume, called } = setup();
    const body = { pregunta: '¿Es verdad?', post_id: 'a'.repeat(24), modo: 'verificar' };
    expect((await request(app).post('/api/ai/assistant').send(body)).status).toBe(200);
    expect(consume).toHaveBeenLastCalledWith(subject, true);
    expect((await request(app).post('/api/ai/assistant').send({ pregunta: 'hola', modo: 'explorar' })).status).toBe(200);
    expect(consume).toHaveBeenLastCalledWith(subject);
    expect(called).toHaveBeenCalledTimes(2);
  });
  it('rejects modo verificar with 404 and charges nothing while verification is disabled', async () => {
    const { app, consume, called } = setup('false');
    const response = await request(app).post('/api/ai/assistant').send({ pregunta: '¿Es verdad?', modo: 'verificar' });
    expect(response.status).toBe(404);
    expect(consume).not.toHaveBeenCalled(); expect(called).not.toHaveBeenCalled();
    expect((await request(app).post('/api/ai/assistant').send({ pregunta: 'hola', post_id: 'a'.repeat(24) })).status).toBe(200);
    expect(consume).toHaveBeenLastCalledWith(subject);
  });
  it('validates the verification flag and requires the assistant', () => {
    const env = { JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test' };
    expect(() => loadConfig({ ...env, ASSISTANT_VERIFY_ENABLED: 'yes' })).toThrow('ASSISTANT_VERIFY_ENABLED');
    expect(() => loadConfig({ ...env, ASSISTANT_VERIFY_ENABLED: 'true' })).toThrow('requires ASSISTANT_ENABLED');
    expect(config('false').assistant?.verify).toBe(false);
    expect(loadConfig({ ...env, ASSISTANT_ENABLED: 'true', ASSISTANT_REDIS_URL: 'redis://localhost' }).assistant?.verify).toBe(false);
  });
  it('explains the verification limit in its 429 without calling AI', async () => {
    const { app, consume, called } = setup(); consume.mockResolvedValue({ allowed: false, retryAfter: 42 });
    const response = await request(app).post('/api/ai/assistant').send({ pregunta: '¿Es verdad?', modo: 'verificar' });
    expect(response.status).toBe(429); expect(response.headers['retry-after']).toBe('42');
    expect(response.body.error).toContain('10 verifications');
    expect(called).not.toHaveBeenCalled();
  });
  it('closes Redis on process shutdown and keeps the route disabled by default', async () => {
    const { app, close } = setup(); app.emit('gateway:shutdown'); expect(close).toHaveBeenCalledTimes(1);
    const disabled = createApp(loadConfig({ JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test' }));
    expect((await request(disabled).post('/api/ai/assistant').send({ pregunta: 'hola' })).status).toBe(404);
    expect((await request(disabled).options('/api/ai/assistant').set('Access-Control-Request-Method','POST')).status).toBe(404);
  });
  it('returns sanitized body errors and rejects unsafe AI origins', async () => {
    const { app, consume } = setup();
    expect((await request(app).post('/api/ai/assistant').set('Content-Type','application/json').send('{')).status).toBe(400);
    expect((await request(app).post('/api/ai/assistant').send({ pregunta: 'a'.repeat(20_000) })).status).toBe(413);
    expect(consume).not.toHaveBeenCalled();
    for (const value of ['http://user:secret@ai', 'http://ai/path', 'http://ai?q=secret']) {
      expect(() => loadConfig({ JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test', ASSISTANT_ENABLED: 'true', ASSISTANT_REDIS_URL: 'redis://localhost', AI_SERVICE_URL: value })).toThrow('AI_SERVICE_URL');
    }
  });
  it('shares the daily quota with public semantic searches and validates before charging', async () => {
    const { app, consume, called } = setup();
    expect((await request(app).get('/api/posts/semantic-search?q=clase&days=14&limit=10')).status).toBe(200);
    expect(consume).toHaveBeenCalledWith(subject);
    expect((await request(app).get('/api/posts/semantic-search?q=a&limit=21')).status).toBe(400);
    expect(consume).toHaveBeenCalledTimes(1);
    consume.mockResolvedValueOnce({ allowed: false, retryAfter: 99 });
    expect((await request(app).post('/api/ai/assistant').send({ pregunta: 'hola' })).status).toBe(429);
    expect(called).toHaveBeenCalledTimes(1);
  });
  it('validates the enabling flag and Redis URL without exposing credentials', () => {
    const env = { JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test' };
    expect(() => loadConfig({ ...env, ASSISTANT_ENABLED: 'yes' })).toThrow('ASSISTANT_ENABLED');
    for (const value of ['', 'http://password@redis', 'redis://']) expect(() => loadConfig({ ...env, ASSISTANT_ENABLED: 'true', ASSISTANT_REDIS_URL: value })).toThrow('ASSISTANT_REDIS_URL');
  });
});
describe('assistant streaming proxy', () => {
  function app(fetcher: typeof fetch) {
    const { consume, authenticate } = setup();
    const proxies = { ai: assistantProxy('http://ai-service:3000', fetcher) } as Record<ServiceName, RequestHandler>;
    return createApp(config(), { authenticate, proxies, assistantQuota: { consume, close() {} } });
  }
  it('streams frames, drops the query string and sends only the JWT and input', async () => {
    const frames = 'event: progreso\ndata: {"fase":"buscando"}\n\nevent: fin\ndata: {}\n\n';
    const fetcher = vi.fn().mockResolvedValue(new Response(frames, { headers: { 'Content-Type': 'text/event-stream' } }));
    const response = await request(app(fetcher)).post('/api/ai/assistant?token=never-forward').set('Authorization','Bearer jwt').send({ pregunta: 'hola' });
    expect(response.status).toBe(200); expect(response.headers['x-served-by']).toBeTruthy(); expect(response.text).toBe(frames); expect(response.headers['x-accel-buffering']).toBe('no');
    expect(fetcher.mock.calls[0]![0]).toBe('http://ai-service:3000/ai/assistant');
    expect(fetcher.mock.calls[0]![1].headers.authorization).toBe('Bearer jwt');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('forwards the validated mode to ai-service unchanged', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('event: fin\ndata: {}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
    const body = { pregunta: '¿Es verdad?', post_id: 'a'.repeat(24), modo: 'verificar' };
    expect((await request(app(fetcher)).post('/api/ai/assistant').send(body)).status).toBe(200);
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual(body);
  });
  it.each([401,403,429,503,500])('sanitizes upstream errors (%s)', async (status) => {
    const response = await request(app(vi.fn().mockResolvedValue(new Response('secret', { status })))).post('/api/ai/assistant').send({ pregunta: 'hola' });
    expect(response.status).toBe(status === 500 ? 502 : status); expect(response.text).not.toContain('secret');
  });
  it('rejects invalid content types and network failures', async () => {
    for (const fetcher of [vi.fn().mockResolvedValue(new Response('{}')), vi.fn().mockRejectedValue(new Error('secret'))]) {
      const response = await request(app(fetcher)).post('/api/ai/assistant').send({ pregunta: 'hola' });
      expect(response.status).toBe(502); expect(response.text).not.toContain('secret');
    }
  });
});

it('propagates server telemetry into the streaming transport and closes the upstream span', async () => {
  const start = vi.fn((_req, setHeader) => { setHeader('traceparent', 'server-trace'); setHeader('x-request-id', 'server-id'); });
  const end = vi.fn();
  const telemetry = { proxyStart: start, proxyEnd: end } as unknown as import('../../src/observability/telemetry.js').Telemetry;
  const fetcher = vi.fn().mockResolvedValue(new Response('event: fin\ndata: {}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
  const { consume, authenticate } = setup();
  const proxies = { ai: assistantProxy('http://ai-service:3000', fetcher, undefined, telemetry) } as Record<ServiceName, RequestHandler>;
  const app = createApp(config(), { authenticate, proxies, assistantQuota: { consume, close() {} } });
  await request(app).post('/api/ai/assistant').set('traceparent', 'forged').send({ pregunta: 'hola' });
  expect(fetcher.mock.calls[0]![1].headers).toMatchObject({ traceparent: 'server-trace', 'x-request-id': 'server-id' });
  expect(start).toHaveBeenCalledTimes(1); expect(end).toHaveBeenCalledWith(expect.anything(), 200);
});
