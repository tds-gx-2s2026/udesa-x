import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { RequestHandler } from 'express';
import { createApp } from '../../src/app.js';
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
  const app = createApp(config, { proxies, authenticate, assistantQuota: { consume, close() {} } });
  return { app, consume, proxied, authenticate };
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
