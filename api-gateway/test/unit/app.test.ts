import type { RequestHandler } from 'express';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp as actualCreateApp } from '../../src/app.js';
import { AuthenticationError } from '../../src/auth.js';
const createApp: typeof actualCreateApp = (config, dependencies = {}) => actualCreateApp(config, { authenticate: async () => {}, ...dependencies });
import type { GatewayConfig } from '../../src/config.js';
import type { ServiceName } from '../../src/routes.js';

const config: GatewayConfig = {
  jwtSecret: 'a'.repeat(32), internalApiKey: 'test-key', identityStateTimeoutMs: 100,
  port: 8088,
  trustProxyHops: 0,
  identityUrl: 'http://identity.invalid',
  postUrl: 'http://post.invalid',
  socialUrl: 'http://social.invalid',
  notificationUrl: 'http://notification.invalid',
  messagingUrl: 'http://messaging.invalid',
  corsOrigins: ['https://mobile.example'],
  rateLimitWindowMs: 60_000,
  rateLimitMax: 100,
  mediaRateLimitMax: 1000,
  upstreamTimeoutMs: 100,
  requestTimeoutMs: 900_000,
};

function fakeProxies(spy = vi.fn()): Record<ServiceName, RequestHandler> {
  const handler: RequestHandler = (req, res) => {
    spy({ url: req.url, headers: req.headers });
    res.status(200).json({ proxied: true });
  };
  return { identity: handler, post: handler, social: handler, notification: handler, messaging: handler, ai: handler };
}

describe('gateway app', () => {
  it.each([
    ['GET', '/posts/feed'],
    ['GET', '/health'],
    ['GET', '/api'],
    ['POST', '/identity/auth/login'],
    ['GET', '/api/api/posts/feed'],
    ['GET', '/API/posts/feed'],
    ['GET', '/api/identity/internal/users/abc'],
    ['GET', '/api/social/internal/feed-authors'],
    ['POST', '/api/posts/internal/users/550e8400-e29b-41d4-a716-446655440000/deleted'],
    ['POST', '/api/social/internal/users/550e8400-e29b-41d4-a716-446655440000/deleted'],
  ])('rejects %s %s before proxying', async (method, path) => {
    const spy = vi.fn();
    const app = createApp(config, { proxies: fakeProxies(spy) });
    const response = method === 'POST' ? await request(app).post(path) : await request(app).get(path);
    expect(response.status).toBe(404);
    expect(spy).not.toHaveBeenCalled();
    const preflight = await request(app).options(path).set('Access-Control-Request-Method', method);
    expect(preflight.status).toBe(404);
  });

  it('reports its own health without contacting an upstream', async () => {
    const response = await request(createApp(config, { proxies: fakeProxies() })).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', service: 'api-gateway' });
  });

  it('returns the same 404 for internal and unknown routes', async () => {
    const app = createApp(config, { proxies: fakeProxies() });
    const [internal, unknown] = await Promise.all([
      request(app).get('/internal/feed-authors'),
      request(app).get('/unknown'),
    ]);
    expect(internal.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(internal.body).toEqual(unknown.body);
  });

  it.each([
    [new AuthenticationError(401), 401, 'Invalid or expired access token'],
    [new AuthenticationError(403), 403, 'Forbidden'],
    [new AuthenticationError(503), 503, 'Identity service unavailable'],
    [new Error('unexpected'), 503, 'Identity service unavailable'],
  ])('answers %s with %s, no-store and without proxying', async (error, status, message) => {
    const spy = vi.fn();
    const authenticate = vi.fn(async () => { throw error; });
    const response = await request(createApp(config, { proxies: fakeProxies(spy), authenticate }))
      .get('/api/posts/feed').set('Authorization', 'Bearer token');
    expect(response.status).toBe(status);
    expect(response.body).toEqual({ error: message });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(authenticate).toHaveBeenCalledWith('Bearer token', expect.objectContaining({ service: 'post', upstreamPath: '/posts/feed' }));
    expect(spy).not.toHaveBeenCalled();
  });

  it('routes an allowlisted request, preserves auth/query and strips privileged headers', async () => {
    const spy = vi.fn();
    const app = createApp(config, { proxies: fakeProxies(spy), hostname: 'gateway-test' });
    const response = await request(app)
      .get('/api/posts/feed?cursor=abc')
      .set('Authorization', 'Bearer token')
      .set('X-Internal-Api-Key', 'attacker-key')
      .set('X-Forwarded-For', 'spoofed')
      .set('X-Served-By', 'spoofed');

    expect(response.status).toBe(200);
    expect(response.headers['x-served-by']).toBe('gateway-test');
    expect(spy).toHaveBeenCalledOnce();
    const forwarded = spy.mock.calls[0]?.[0];
    expect(forwarded.url).toBe('/posts/feed?cursor=abc');
    expect(forwarded.headers.authorization).toBe('Bearer token');
    expect(forwarded.headers['x-internal-api-key']).toBeUndefined();
    expect(forwarded.headers['x-forwarded-for']).toBeUndefined();
    expect(forwarded.headers['x-served-by']).toBeUndefined();
  });

  it('forwards GET /api/posts/bookmarks with its query, authenticated', async () => {
    const spy = vi.fn();
    const authenticate = vi.fn(async () => undefined);
    const response = await request(createApp(config, { proxies: fakeProxies(spy), authenticate }))
      .get('/api/posts/bookmarks?cursor=abc').set('Authorization', 'Bearer token');
    expect(response.status).toBe(200);
    expect(authenticate).toHaveBeenCalledWith('Bearer token', expect.objectContaining({ service: 'post', upstreamPath: '/posts/bookmarks' }));
    expect(spy.mock.calls[0]?.[0].url).toBe('/posts/bookmarks?cursor=abc');
  });

  it('rejects raw traversal paths before invoking a proxy', async () => {
    const spy = vi.fn();
    const server = createApp(config, { proxies: fakeProxies(spy) }).listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    try {
      for (const path of ['/api/identity/media/../actuator/health', '/api/identity/media/%2e%2e%2factuator/health']) {
        const status = await new Promise<number | undefined>((resolve, reject) => {
          httpRequest({ hostname: '127.0.0.1', port: (server.address() as AddressInfo).port, path }, (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
          }).on('error', reject).end();
        });
        expect(status).toBe(404);
      }
      expect(spy).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('limits valid and malformed OPTIONS and supports health OPTIONS', async () => {
    const app = createApp({ ...config, rateLimitMax: 1 }, { proxies: fakeProxies() });
    expect((await request(app).options('/api/posts/feed')).status).toBe(404);
    expect((await request(app).options('/api/posts').set('Access-Control-Request-Method', 'POST')).status).toBe(429);
    expect((await request(app).options('/api/health')).status).toBe(204);
    const preflightApp = createApp({ ...config, rateLimitMax: 1 }, { proxies: fakeProxies() });
    expect((await request(preflightApp).options('/api/posts').set('Origin', 'https://mobile.example').set('Access-Control-Request-Method', 'POST')).status).toBe(204);
    expect((await request(preflightApp).get('/api/posts/feed')).status).toBe(429);
  });

  it('uses the configured proxy hop for separate client quotas', async () => {
    const app = createApp({ ...config, rateLimitMax: 1, trustProxyHops: 1 }, { proxies: fakeProxies() });
    expect((await request(app).get('/api/posts/feed').set('X-Forwarded-For', '198.51.100.1')).status).toBe(200);
    expect((await request(app).get('/api/posts/feed').set('X-Forwarded-For', '198.51.100.2')).status).toBe(200);
    expect((await request(app).get('/api/posts/feed').set('X-Forwarded-For', '198.51.100.1')).status).toBe(429);
  });

  it('supports native clients without CORS and paths without a query string', async () => {
    const spy = vi.fn();
    const nativeConfig = { ...config, corsOrigins: [] };
    const response = await request(
      createApp(nativeConfig, { proxies: fakeProxies(spy) }),
    ).post('/api/identity/auth/login');

    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['x-served-by']).toBeTruthy();
    expect(spy.mock.calls[0]?.[0].url).toBe('/auth/login');
  });

  it('applies configured CORS only to an allowed origin', async () => {
    const app = createApp(config, { proxies: fakeProxies() });
    const allowed = await request(app)
      .options('/api/posts')
      .set('Origin', 'https://mobile.example')
      .set('Access-Control-Request-Method', 'POST');
    const denied = await request(app)
      .options('/api/posts')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://mobile.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not answer preflight outside the allowlist', async () => {
    const app = createApp(config, { proxies: fakeProxies() });
    const [unknownRoute, unknownMethod, malformed] = await Promise.all([
      request(app)
        .options('/internal/feed-authors')
        .set('Access-Control-Request-Method', 'GET'),
      request(app)
        .options('/api/posts/feed')
        .set('Access-Control-Request-Method', 'POST'),
      request(app).options('/api/posts/feed'),
    ]);
    expect(unknownRoute.status).toBe(404);
    expect(unknownMethod.status).toBe(404);
    expect(malformed.status).toBe(404);
  });

  it('rate limits public traffic but not health checks', async () => {
    const limited = { ...config, rateLimitMax: 1 };
    const app = createApp(limited, { proxies: fakeProxies() });
    expect((await request(app).get('/api/posts/feed')).status).toBe(200);
    expect((await request(app).get('/api/posts/feed')).status).toBe(429);
    expect((await request(app).get('/api/health')).status).toBe(200);
    expect((await request(app).get('/api/health')).status).toBe(200);
  });

  it('gives media reads their own quota separate from the API quota', async () => {
    const app = createApp({ ...config, rateLimitMax: 1, mediaRateLimitMax: 2 }, { proxies: fakeProxies() });
    expect((await request(app).get('/api/identity/media/avatars/a.jpg')).status).toBe(200);
    expect((await request(app).get('/api/posts/media/b.jpg')).status).toBe(200);
    expect((await request(app).get('/api/posts/feed')).status).toBe(200);
    expect((await request(app).get('/api/posts/media/c.jpg')).status).toBe(429);
    expect((await request(app).get('/api/posts/feed')).status).toBe(429);
  });

  it.each([
    ['API', '/api/posts/feed', { rateLimitMax: 1 }],
    ['media', '/api/posts/media/a.jpg', { mediaRateLimitMax: 1 }],
  ])('answers the %s quota 429 as JSON with RateLimit and Retry-After headers', async (_quota, path, limits) => {
    const app = createApp({ ...config, ...limits }, { proxies: fakeProxies() });
    expect((await request(app).get(path)).status).toBe(200);
    const response = await request(app).get(path);
    expect(response.status).toBe(429);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.body).toEqual({ error: 'Too many requests, please try again later' });
    expect(response.headers['ratelimit-policy']).toBeTruthy();
    expect(response.headers['ratelimit']).toMatch(/r=0/);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('keeps media uploads and non-media reads on the API quota', async () => {
    const app = createApp({ ...config, rateLimitMax: 1, mediaRateLimitMax: 100 }, { proxies: fakeProxies() });
    expect((await request(app).get('/api/posts/media/a.jpg')).status).toBe(200);
    expect((await request(app).put('/api/identity/users/me/avatar')).status).toBe(200);
    expect((await request(app).get('/api/posts/media/b.jpg')).status).toBe(200);
    expect((await request(app).put('/api/identity/users/me/avatar')).status).toBe(429);
  });
});
