import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express, RequestHandler } from 'express';
import { createApp } from '../../src/app.js';
import { AuthenticationError } from '../../src/auth.js';
import { loadConfig } from '../../src/config.js';
import { matchPublicRoute, PUBLIC_ROUTES } from '../../src/routes.js';
import type { ServiceName } from '../../src/routes.js';

export const subject = '11111111-1111-4111-8111-111111111111';
export const other = '22222222-2222-4222-8222-222222222222';
export const POST_ID = 'a'.repeat(24);
export const DRAFT_ID = 'b'.repeat(24);
export const VERIFICATION = '33333333-3333-4333-8333-333333333333';
export const PUBLISH = `/api/posts/${POST_ID}/context-notes/${DRAFT_ID}/publish`;

export function setup(notes = 'true') {
  const config = loadConfig({
    JWT_SECRET: 'x'.repeat(32),
    INTERNAL_API_KEY: 'test',
    ASSISTANT_ENABLED: 'true',
    ASSISTANT_VERIFY_ENABLED: 'true',
    ASSISTANT_NOTES_ENABLED: notes,
    ASSISTANT_REDIS_URL: 'redis://localhost:16379',
  });
  const consume = vi.fn().mockResolvedValue({ allowed: true, retryAfter: 3600 });
  const proxied = vi.fn();
  const proxies = Object.fromEntries(
    (['identity', 'post', 'social', 'notification', 'messaging', 'ai'] as const).map((name) => {
      const handler: RequestHandler = (req, res) => {
        proxied(name, req.url, req.headers);
        res.status(201).json({ ok: true });
      };
      return [name, handler];
    }),
  ) as Record<ServiceName, RequestHandler>;
  const authenticate = vi.fn(async (authorization?: string) => (authorization === 'Bearer other' ? other : subject));
  const draftHeaders = vi.fn();
  const draftBody = vi.fn();
  const notesDraft = vi.fn<RequestHandler>((req, res) => { draftHeaders(req.headers); draftBody(req.body); res.status(201).json({ draft_id: DRAFT_ID }); });
  const app = createApp(config, { proxies, authenticate, notesDraft, assistantQuota: { consume, close() {} } });
  return { app, consume, proxied, authenticate, notesDraft, draftHeaders, draftBody };
}

afterEach(() => vi.restoreAllMocks());

describe('context note routes', () => {
  it('exposes the publish route only for POST with 24-hex ids', () => {
    const path = `/posts/${POST_ID}/context-notes/${DRAFT_ID}/publish`;
    expect(matchPublicRoute('POST', path)).toMatchObject({ service: 'post', upstreamPath: path, anonymous: false });
    expect(matchPublicRoute('POST', `${path}/`)).toMatchObject({ upstreamPath: path });
    expect(matchPublicRoute('GET', path)).toBeNull();
    expect(matchPublicRoute('POST', `/posts/${POST_ID}/context-notes/drafts/publish`)).toBeNull();
    expect(matchPublicRoute('POST', `/posts/xyz/context-notes/${DRAFT_ID}/publish`)).toBeNull();
  });
  it('exposes the draft route only for POST', () => {
    expect(matchPublicRoute('POST', '/ai/notes/draft/')).toMatchObject({ service: 'ai', upstreamPath: '/ai/notes/draft', anonymous: false });
    expect(matchPublicRoute('GET', '/ai/notes/draft')).toBeNull();
    expect(matchPublicRoute('POST', '/ai/notes/draft/x')).toBeNull();
    expect(matchPublicRoute('POST', '/AI/notes/draft')).toBeNull();
  });
  it('never exposes the internal drafts route', async () => {
    const internal = `/internal/posts/${POST_ID}/context-notes/drafts`;
    expect(matchPublicRoute('POST', internal)).toBeNull();
    expect(PUBLIC_ROUTES.some((route) => route.publicPattern.test(internal) || route.telemetryPath.includes('/internal'))).toBe(false);
    const { app, proxied, authenticate } = setup();
    for (const path of [`/api${internal}`, `/api/posts/${POST_ID}/context-notes/drafts`, `/api/posts/internal/${POST_ID}/context-notes/drafts`]) {
      const response = await request(app).post(path).set('Authorization', 'Bearer jwt').send({ text: 'x', sources: [] });
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: 'Route not exposed by API Gateway' });
    }
    expect(authenticate).not.toHaveBeenCalled();
    expect(proxied).not.toHaveBeenCalled();
  });
  it('returns 404 for both note routes while ASSISTANT_NOTES_ENABLED is off', async () => {
    const disabledApps = [setup('false'), { app: createApp(loadConfig({ JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test' })) }];
    for (const { app } of disabledApps) {
      for (const path of ['/api/ai/notes/draft', PUBLISH]) {
        expect((await request(app).post(path).send({ verificacion_id: VERIFICATION })).status).toBe(404);
        expect((await request(app).options(path).set('Access-Control-Request-Method', 'POST')).status).toBe(404);
      }
    }
    const { authenticate, proxied, consume } = disabledApps[0] as ReturnType<typeof setup>;
    expect(authenticate).not.toHaveBeenCalled();
    expect(proxied).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
  });
  it('forwards publish to post-service on the canonical path and strips forged headers', async () => {
    const { app, proxied, consume } = setup();
    const response = await request(app).post(`${PUBLISH}/`).set('Authorization', 'Bearer jwt')
      .set('X-Internal-Api-Key', 'forged').set('X-User-Id', 'attacker').send({ text: 'Aclaración', sources: ['https://chequeado.com/x'] });
    expect(response.status).toBe(201);
    const [service, url, headers] = proxied.mock.calls[0]!;
    expect(service).toBe('post');
    expect(url).toBe(PUBLISH.replace(/^\/api/, ''));
    expect(headers['x-internal-api-key']).toBeUndefined();
    expect(headers['x-user-id']).toBeUndefined();
    expect(consume).not.toHaveBeenCalled();
  });
});

describe('context note draft admission', () => {
  it('forwards a valid draft request without charging the assistant quota', async () => {
    const { app, notesDraft, consume, proxied, authenticate, draftBody } = setup();
    const response = await request(app).post('/api/ai/notes/draft').set('Authorization', 'Bearer jwt').send({ verificacion_id: VERIFICATION });
    expect(response.status).toBe(201); expect(response.headers['cache-control']).toBe('no-store');
    expect(notesDraft).toHaveBeenCalledTimes(1); expect(draftBody).toHaveBeenCalledWith({ verificacion_id: VERIFICATION });
    expect(consume).not.toHaveBeenCalled(); expect(proxied).not.toHaveBeenCalled();
    expect(authenticate).toHaveBeenCalledWith('Bearer jwt', expect.objectContaining({ service: 'ai', upstreamPath: '/ai/notes/draft' }));
  });
  it('answers 503 post_unavailable without calling the draft proxy when draining', async () => {
    const { app, notesDraft } = setup();
    app.emit('gateway:shutdown');
    const response = await request(app).post('/api/ai/notes/draft').set('Authorization', 'Bearer jwt').send({ verificacion_id: VERIFICATION });
    expect(response.status).toBe(503); expect(response.body).toEqual({ error: 'post_unavailable' }); expect(response.headers['cache-control']).toBe('no-store');
    expect(notesDraft).not.toHaveBeenCalled();
  });
  it('accepts an uppercase UUID', async () => {
    const { app, notesDraft } = setup();
    expect((await request(app).post('/api/ai/notes/draft').send({ verificacion_id: VERIFICATION.toUpperCase() })).status).toBe(201);
    expect(notesDraft).toHaveBeenCalledTimes(1);
  });
  it('strips client-controlled headers before drafting', async () => {
    const { app, draftHeaders } = setup();
    await request(app).post('/api/ai/notes/draft').set('X-Internal-Api-Key', 'forged').set('X-User-Id', 'attacker').set('traceparent', 'forged').send({ verificacion_id: VERIFICATION });
    const headers = draftHeaders.mock.calls[0]![0];
    expect(headers['x-internal-api-key']).toBeUndefined(); expect(headers['x-user-id']).toBeUndefined(); expect(headers.traceparent).toBeUndefined();
  });
  it.each([null, [], {}, { verificacion_id: 'abc' }, { verificacion_id: 123 }, { verificacion_id: VERIFICATION, post_id: POST_ID }, { pregunta: 'hola' }])('rejects %j with 400 invalid_request before ai-service', async (input) => {
    const { app, notesDraft, consume } = setup();
    const response = await request(app).post('/api/ai/notes/draft').set('Content-Type', 'application/json').send(JSON.stringify(input));
    expect(response.status).toBe(400); expect(response.body).toEqual({ error: 'invalid_request' }); expect(notesDraft).not.toHaveBeenCalled(); expect(consume).not.toHaveBeenCalled();
  });
  it('rejects malformed JSON, non-JSON bodies and bodies over 1 KiB', async () => {
    const { app, notesDraft } = setup();
    expect((await request(app).post('/api/ai/notes/draft').set('Content-Type', 'application/json').send('{')).body).toEqual({ error: 'invalid_request' });
    expect((await request(app).post('/api/ai/notes/draft').set('Content-Type', 'text/plain').send(VERIFICATION)).status).toBe(400);
    const big = await request(app).post('/api/ai/notes/draft').send({ verificacion_id: VERIFICATION, pad: 'x'.repeat(1100) });
    expect(big.status).toBe(413); expect(big.body).toEqual({ error: 'invalid_request' });
    expect(notesDraft).not.toHaveBeenCalled();
  });
  it('rejects revoked sessions and fails closed when Identity is down, before drafting', async () => {
    const { app, authenticate, notesDraft } = setup();
    authenticate.mockRejectedValueOnce(new AuthenticationError(401)).mockRejectedValueOnce(new Error('down'));
    expect((await request(app).post('/api/ai/notes/draft').send({ verificacion_id: VERIFICATION })).status).toBe(401);
    expect((await request(app).post('/api/ai/notes/draft').send({ verificacion_id: VERIFICATION })).status).toBe(503);
    expect(notesDraft).not.toHaveBeenCalled();
  });
  it('keeps the assistant body contract unchanged', async () => {
    const { app, notesDraft, consume } = setup();
    expect((await request(app).post('/api/ai/assistant').send({ verificacion_id: VERIFICATION })).status).toBe(400);
    expect(notesDraft).not.toHaveBeenCalled(); expect(consume).not.toHaveBeenCalled();
  });
});

describe('context note publish rate limit', () => {
  const publish = (app: Express, token = 'Bearer jwt') => request(app).post(PUBLISH).set('Authorization', token).send({ text: 'Aclaración', sources: ['https://chequeado.com/x'] });
  it('limits note publications to 10 per user per hour', async () => {
    const { app, proxied } = setup();
    for (let i = 0; i < 10; i += 1) expect((await publish(app)).status).toBe(201);
    const limited = await publish(app);
    expect(limited.status).toBe(429); expect(limited.body).toEqual({ error: 'Too many requests, please try again later' });
    expect(limited.body.code).toBeUndefined();
    expect(limited.headers['retry-after']).toBeDefined(); expect(limited.headers['ratelimit-policy']).toMatch(/q=10; w=3600/);
    expect(proxied).toHaveBeenCalledTimes(10);
  });
  it('counts per verified user, not per IP, and leaves replies alone', async () => {
    const { app } = setup();
    for (let i = 0; i < 11; i += 1) await publish(app);
    expect((await publish(app, 'Bearer other')).status).toBe(201);
    expect((await request(app).post(`/api/posts/${POST_ID}/replies`).set('Authorization', 'Bearer jwt').send({ content: 'hola' })).status).toBe(201);
  });
  it('does not count rejected authentications', async () => {
    const { app, authenticate } = setup();
    for (let i = 0; i < 5; i += 1) authenticate.mockRejectedValueOnce(new AuthenticationError(401));
    for (let i = 0; i < 5; i += 1) expect((await publish(app)).status).toBe(401);
    for (let i = 0; i < 10; i += 1) expect((await publish(app)).status).toBe(201);
    expect((await publish(app)).status).toBe(429);
  });
  it('fails closed without a verified subject', async () => {
    const { app, authenticate, proxied } = setup(); authenticate.mockResolvedValueOnce(undefined);
    const response = await publish(app);
    expect(response.status).toBe(503); expect(response.body).toEqual({ error: 'Identity service unavailable' }); expect(proxied).not.toHaveBeenCalled();
  });
});
