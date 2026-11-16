import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp as actualCreateApp } from '../../src/app.js';
const createApp: typeof actualCreateApp = (config, dependencies = {}) => actualCreateApp(config, { authenticate: async () => {}, ...dependencies });
import type { GatewayConfig } from '../../src/config.js';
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

describe('gateway proxy', () => {
  it.each([
    ['put', '/devices/installation_1.test-2/', '/devices/installation_1.test-2', 200, { installationId: 'installation_1.test-2', active: true }],
    ['delete', '/devices/installation_1.test-2/', '/devices/installation_1.test-2', 204, null],
    ['get', '/notifications/?cursor=abc%2F%2B%3D', '/notifications?cursor=abc%2F%2B%3D', 200, { items: [{ id: '507f1f77bcf86cd799439011', read: false }], nextCursor: 'next' }],
    ['get', '/notifications/unread-count/', '/notifications/unread-count', 200, { count: 1 }],
    ['patch', '/notifications/507F1F77BCF86CD799439011/read/', '/notifications/507F1F77BCF86CD799439011/read', 204, null],
    ['post', '/notifications/read-all/', '/notifications/read-all', 200, { updated: 1 }],
    ['delete', '/notifications/507f1f77bcf86cd799439011/', '/notifications/507f1f77bcf86cd799439011', 204, null],
  ] as const)('proxies notification %s %s with its method, query, Bearer and response', async (method, path, upstreamPath, status, body) => {
    let received: { method?: string; url?: string; authorization?: string } = {};
    const upstream = createServer((incoming, response) => {
      received = { method: incoming.method, url: incoming.url, authorization: incoming.headers.authorization };
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(body === null ? undefined : JSON.stringify(body));
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    try {
      const notificationUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
      const response = await request(createApp({ ...config, notificationUrl }))[method](`/api${path}`)
        .set('Authorization', 'Bearer test-token');
      expect(response.status).toBe(status);
      expect(received).toEqual({ method: method.toUpperCase(), url: upstreamPath, authorization: 'Bearer test-token' });
      if (body === null) expect(response.text).toBe('');
      else expect(response.body).toEqual(body);
    } finally {
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });

  it.each([400, 404, 503])('preserves notification upstream error %s', async (status) => {
    const upstream = createServer((_incoming, response) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ detail: 'Notification error' }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    try {
      const notificationUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
      const response = await request(createApp({ ...config, notificationUrl })).get('/api/notifications');
      expect(response.status).toBe(status);
      expect(response.body).toEqual({ detail: 'Notification error' });
    } finally {
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });

  it('returns the usual proxy error when notification-service is unavailable', async () => {
    const upstream = createServer();
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const notificationUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    const response = await request(createApp({ ...config, notificationUrl })).get('/api/notifications');
    expect(response.status).toBe(502);
    expect(response.body).toEqual({ error: 'Upstream service unavailable' });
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
      const app = createApp({ ...config, identityUrl: target, postUrl: target, socialUrl: target, notificationUrl: target });
      const search = await request(app).get('/api/identity/users/search?q=ana%20lopez&cursor=a%2Fb')
        .set('Authorization', 'Bearer test-token');
      expect(search.status).toBe(200);
      expect(search.body.url).toBe('/users/search?q=ana%20lopez&cursor=a%2Fb');
      expect(search.body.authorization).toBe('Bearer test-token');
      const deviceBody = JSON.stringify({ token: 'native-fcm-token', platform: 'ANDROID' });
      const device = await request(app).put('/api/devices/installation-1')
        .set('Authorization', 'Bearer test-token').set('Content-Type', 'application/json').send(deviceBody);
      expect(device.status).toBe(200);
      expect(device.body).toMatchObject({ method: 'PUT', url: '/devices/installation-1',
        body: Buffer.from(deviceBody).toString('base64'), authorization: 'Bearer test-token' });
      const json = '{"identifier":"ana","password":"test-only"}';
      const login = await request(app).post('/api/identity/auth/login')
        .set('Content-Type', 'application/json').send(json);
      expect(login.status).toBe(200);
      expect(login.body).toMatchObject({ method: 'POST', url: '/auth/login', body: Buffer.from(json).toString('base64') });
      const adminLogin = await request(app).post('/api/identity/auth/admin/login')
        .set('Content-Type', 'application/json').send(json);
      expect(adminLogin.status).toBe(200);
      expect(adminLogin.body).toMatchObject({ method: 'POST', url: '/auth/admin/login', body: Buffer.from(json).toString('base64') });
      const resetPage = await request(app).get('/api/identity/auth/reset-password?token=abc.DEF-_123%2B%3D');
      expect(resetPage.status).toBe(200);
      expect(resetPage.body).toMatchObject({ method: 'GET', url: '/auth/reset-password?token=abc.DEF-_123%2B%3D' });
      const form = 'token=abc.DEF-_123%2B%3D&password=N%C3%BCeva+clave%26123&confirmPassword=N%C3%BCeva+clave%26123';
      const reset = await request(app).post('/api/identity/auth/reset-password')
        .set('Content-Type', 'application/x-www-form-urlencoded').send(form);
      expect(reset.status).toBe(200);
      expect(reset.body).toMatchObject({ method: 'POST', url: '/auth/reset-password', contentType: 'application/x-www-form-urlencoded', body: Buffer.from(form).toString('base64') });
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
      const requests = await request(app).get('/api/social/follow-requests?cursor=eyJpZCI6MX0%3D').set('Authorization', 'Bearer test-token');
      expect(requests.status).toBe(200);
      expect(requests.body).toMatchObject({ method: 'GET', url: '/follow-requests?cursor=eyJpZCI6MX0%3D', authorization: 'Bearer test-token' });
      const approve = await request(app).post('/api/social/follow-requests/550e8400-e29b-41d4-a716-446655440000/approve');
      expect(approve.status).toBe(200);
      expect(approve.body).toMatchObject({ method: 'POST', url: '/follow-requests/550e8400-e29b-41d4-a716-446655440000/approve' });
      const reject = await request(app).delete('/api/social/follow-requests/550e8400-e29b-41d4-a716-446655440000');
      expect(reject.status).toBe(200);
      expect(reject.body).toMatchObject({ method: 'DELETE', url: '/follow-requests/550e8400-e29b-41d4-a716-446655440000' });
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
});

describe('gateway proxy: media ranges (#34)', () => {
  const video = Buffer.from('0123456789abcdefghij');

  async function withPostUpstream(run: (postUrl: string, received: { range?: string; url?: string }) => Promise<void>) {
    const received: { range?: string; url?: string } = {};
    const upstream = createServer((incoming, response) => {
      received.range = incoming.headers.range;
      received.url = incoming.url;
      const match = /^bytes=(\d+)-(\d+)$/.exec(incoming.headers.range ?? '');
      if (!match) {
        response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': video.length, 'Accept-Ranges': 'bytes' });
        response.end(video);
        return;
      }
      const [start, end] = [Number(match[1]), Number(match[2])];
      if (start >= video.length) {
        response.writeHead(416, { 'Content-Range': `bytes */${video.length}` });
        response.end();
        return;
      }
      const slice = video.subarray(start, end + 1);
      response.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Length': slice.length,
        'Content-Range': `bytes ${start}-${end}/${video.length}`,
        'Accept-Ranges': 'bytes',
      });
      response.end(slice);
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    try {
      await run(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`, received);
    } finally {
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  }

  it('forwards Range to post-service and returns the 206 with its headers and exact bytes', async () => {
    await withPostUpstream(async (postUrl, received) => {
      const response = await request(createApp({ ...config, postUrl }))
        .get('/api/posts/media/550e8400-e29b-41d4-a716-446655440000.mp4')
        .set('Range', 'bytes=2-5')
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(received).toEqual({ range: 'bytes=2-5', url: '/media/550e8400-e29b-41d4-a716-446655440000.mp4' });
      expect(response.status).toBe(206);
      expect(response.headers['content-range']).toBe('bytes 2-5/20');
      expect(response.headers['accept-ranges']).toBe('bytes');
      expect(response.headers['content-length']).toBe('4');
      expect(response.headers['content-type']).toBe('video/mp4');
      expect((response.body as Buffer).toString()).toBe('2345');
    });
  });

  it('returns the upstream 416 with its Content-Range unchanged', async () => {
    await withPostUpstream(async (postUrl) => {
      const response = await request(createApp({ ...config, postUrl }))
        .get('/api/posts/media/550e8400-e29b-41d4-a716-446655440000.mp4')
        .set('Range', 'bytes=50-60');
      expect(response.status).toBe(416);
      expect(response.headers['content-range']).toBe('bytes */20');
    });
  });
});
