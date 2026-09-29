import type { RequestHandler } from 'express';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp as actualCreateApp } from '../src/app.js';
const createApp: typeof actualCreateApp = (config, dependencies = {}) => actualCreateApp(config, { authenticate: async () => {}, ...dependencies });
import type { GatewayConfig } from '../src/config.js';
import type { ServiceName } from '../src/routes.js';

const config: GatewayConfig = {
  jwtSecret: 'a'.repeat(32), internalApiKey: 'test-key', identityStateTimeoutMs: 100,
  port: 8088,
  trustProxyHops: 0,
  identityUrl: 'http://identity.invalid',
  postUrl: 'http://post.invalid',
  socialUrl: 'http://social.invalid',
  corsOrigins: ['https://mobile.example'],
  rateLimitWindowMs: 60_000,
  rateLimitMax: 100,
  mediaRateLimitMax: 1000,
  upstreamTimeoutMs: 100,
};

function fakeProxies(spy = vi.fn()): Record<ServiceName, RequestHandler> {
  const handler: RequestHandler = (req, res) => {
    spy({ url: req.url, headers: req.headers });
    res.status(200).json({ proxied: true });
  };
  return { identity: handler, post: handler, social: handler };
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

  it('preserves query, JSON and multipart bytes through the real proxy for each service', async () => {
    const upstream = createServer(async (incoming, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({
        method: incoming.method,
        url: incoming.url,
        body: Buffer.concat(chunks).toString('base64'),
        contentType: incoming.headers['content-type'],
        authorization: incoming.headers.authorization,
      }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    try {
      const target = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
      const app = createApp({ ...config, identityUrl: target, postUrl: target, socialUrl: target });
      const search = await request(app).get('/api/identity/users/search?q=ana%20lopez&cursor=a%2Fb')
        .set('Authorization', 'Bearer test-token');
      expect(search.status).toBe(200);
      expect(search.body.url).toBe('/users/search?q=ana%20lopez&cursor=a%2Fb');
      expect(search.body.authorization).toBe('Bearer test-token');
      const json = '{"identifier":"ana","password":"test-only"}';
      const login = await request(app).post('/api/identity/auth/login')
        .set('Content-Type', 'application/json').send(json);
      expect(login.status).toBe(200);
      expect(login.body).toMatchObject({ method: 'POST', url: '/auth/login', body: Buffer.from(json).toString('base64') });
      const adminLogin = await request(app).post('/api/identity/auth/admin/login')
        .set('Content-Type', 'application/json').send(json);
      expect(adminLogin.status).toBe(200);
      expect(adminLogin.body).toMatchObject({ method: 'POST', url: '/auth/admin/login', body: Buffer.from(json).toString('base64') });
      const multipart = '--test-boundary\r\nContent-Disposition: form-data; name="image"; filename="test.png"\r\nContent-Type: image/png\r\n\r\nimage-content\r\n--test-boundary--\r\n';
      const upload = await request(app).post('/api/posts')
        .set('Content-Type', 'multipart/form-data; boundary=test-boundary').send(multipart);
      expect(upload.status).toBe(200);
      expect(upload.body).toMatchObject({ method: 'POST', url: '/posts', contentType: 'multipart/form-data; boundary=test-boundary', body: Buffer.from(multipart).toString('base64') });
      const follow = await request(app).delete('/api/social/follows/550e8400-e29b-41d4-a716-446655440000');
      expect(follow.status).toBe(200);
      expect(follow.body).toMatchObject({ method: 'DELETE', url: '/follows/550e8400-e29b-41d4-a716-446655440000' });
      const blocks = await request(app).get('/api/social/blocks?cursor=eyJpZCI6MX0%3D').set('Authorization', 'Bearer test-token');
      expect(blocks.status).toBe(200);
      expect(blocks.body).toMatchObject({ method: 'GET', url: '/blocks?cursor=eyJpZCI6MX0%3D', authorization: 'Bearer test-token' });
      for (const method of ['post', 'delete'] as const) {
        const block = await request(app)[method]('/api/social/blocks/550e8400-e29b-41d4-a716-446655440000');
        expect(block.status).toBe(200);
        expect(block.body).toMatchObject({ method: method.toUpperCase(), url: '/blocks/550e8400-e29b-41d4-a716-446655440000' });
      }
      for (const list of ['followers', 'following']) {
        const connections = await request(app).get(`/api/social/profiles/550e8400-e29b-41d4-a716-446655440000/${list}?cursor=abc`);
        expect(connections.status).toBe(200);
        expect(connections.body.url).toBe(`/profiles/550e8400-e29b-41d4-a716-446655440000/${list}?cursor=abc`);
      }
      for (const path of ['/api/identity/media/avatar.png', '/api/posts/media/image.png']) {
        const media = await request(app).get(path);
        expect(media.status).toBe(200);
        expect(media.body.url).toBe(path.includes('identity') ? '/media/avatar.png' : '/media/image.png');
      }
    } finally {
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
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

  it('proxies through the real middleware without forwarding client-controlled headers', async () => {
    let upstreamHeaders: Record<string, string | string[] | undefined> = {};
    const upstream = createServer((incoming, response) => {
      upstreamHeaders = incoming.headers;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ proxied: true }));
    });
    await new Promise<void>((resolve, reject) => {
      upstream.once('error', reject);
      upstream.listen(0, '127.0.0.1', resolve);
    });

    try {
      const address = upstream.address() as AddressInfo;
      const realProxyConfig = {
        ...config,
        postUrl: `http://127.0.0.1:${address.port}`,
      };
      const response = await request(createApp(realProxyConfig, { hostname: 'gateway-test' }))
        .get('/api/posts/feed?cursor=abc')
        .set('Authorization', 'Bearer token')
        .set('X-Internal-Api-Key', 'attacker-key')
        .set('X-Forwarded-For', 'spoofed')
        .set('X-Forwarded-Host', 'spoofed')
        .set('X-Served-By', 'spoofed');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ proxied: true });
      expect(response.headers['x-served-by']).toBe('gateway-test');
      expect(upstreamHeaders.authorization).toBe('Bearer token');
      expect(upstreamHeaders['x-internal-api-key']).toBeUndefined();
      expect(upstreamHeaders['x-served-by']).toBeUndefined();
      expect(upstreamHeaders['x-forwarded-for']).not.toBe('spoofed');
      expect(upstreamHeaders['x-forwarded-host']).not.toBe('spoofed');
    } finally {
      await new Promise<void>((resolve, reject) =>
        upstream.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it.each([false, true])('handles upstream failure with partial response=%s', async (partial) => {
    const upstream = createServer((_incoming, response) => {
      if (partial) {
        response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': '1000' });
        response.write('partial-image');
        setTimeout(() => response.destroy(), 20);
      } else {
        response.destroy();
      }
    });
    await new Promise<void>((resolve, reject) => {
      upstream.once('error', reject);
      upstream.listen(0, '127.0.0.1', resolve);
    });
    try {
      const app = createApp({ ...config, postUrl: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}` });
      if (partial) {
        await expect(request(app).get('/api/posts/media/image.png')).rejects.toThrow();
      } else {
        const response = await request(app).get('/api/posts/feed');
        expect(response.status).toBe(502);
        expect(response.body).toEqual({ error: 'Upstream service unavailable' });
      }
    } finally {
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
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

  it('keeps media uploads and non-media reads on the API quota', async () => {
    const app = createApp({ ...config, rateLimitMax: 1, mediaRateLimitMax: 100 }, { proxies: fakeProxies() });
    expect((await request(app).get('/api/posts/media/a.jpg')).status).toBe(200);
    expect((await request(app).put('/api/identity/users/me/avatar')).status).toBe(200);
    expect((await request(app).get('/api/posts/media/b.jpg')).status).toBe(200);
    expect((await request(app).put('/api/identity/users/me/avatar')).status).toBe(429);
  });
});
