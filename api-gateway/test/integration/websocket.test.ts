import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthenticationError } from '../../src/auth.js';
import { createApp, createUpgradeHandler, type AppDependencies } from '../../src/app.js';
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
  corsOrigins: [],
  rateLimitWindowMs: 60_000,
  rateLimitMax: 100,
  mediaRateLimitMax: 1000,
  upstreamTimeoutMs: 100,
  requestTimeoutMs: 900_000,
};

const servers: Server[] = [];
const sockets: Duplex[] = [];

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(servers.splice(0).map((server) => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  }));
});

// Upstream that accepts the handshake, records it and echoes what it receives.
async function echoUpstream() {
  const handshakes: { url?: string; headers: IncomingHttpHeaders }[] = [];
  const upstream = createServer((_request, response) => {
    response.writeHead(500);
    response.end();
  });
  upstream.on('upgrade', (request, socket: Duplex) => {
    sockets.push(socket);
    handshakes.push({ url: request.url, headers: request.headers });
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.pipe(socket);
  });
  return { handshakes, port: await listen(upstream) };
}

async function gateway(overrides: Partial<GatewayConfig> = {}, dependencies: AppDependencies = {}) {
  const app = createApp({ ...config, ...overrides }, { authenticate: async () => {}, ...dependencies });
  const server = createServer(app);
  server.on('upgrade', createUpgradeHandler(app));
  return listen(server);
}

type Result =
  | { kind: 'upgraded'; socket: Duplex }
  | { kind: 'response'; status: number; body: string; headers: IncomingHttpHeaders };

function handshake(port: number, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Result> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest({
      port, path, method, host: '127.0.0.1',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', ...headers },
    });
    outgoing.on('upgrade', (_response, socket) => {
      sockets.push(socket);
      resolve({ kind: 'upgraded', socket });
    });
    outgoing.on('response', (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ kind: 'response', status: response.statusCode ?? 0, body, headers: response.headers }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

function echoed(socket: Duplex, message: string): Promise<string> {
  return new Promise((resolve) => {
    socket.once('data', (chunk) => resolve(String(chunk)));
    socket.write(message);
  });
}

const upstreamOf = (port: number) => `http://127.0.0.1:${port}`;

describe('WebSocket upgrade', () => {
  it('tunnels the allowed route to messaging with the Bearer and the rewritten path', async () => {
    const upstream = await echoUpstream();
    const port = await gateway({ messagingUrl: upstreamOf(upstream.port) });

    const result = await handshake(port, '/api/ws/messages/?token=leak', { Authorization: 'Bearer test-token' });

    expect(result.kind).toBe('upgraded');
    if (result.kind !== 'upgraded') return;
    expect(await echoed(result.socket, 'ping')).toBe('ping');
    expect(upstream.handshakes[0]?.url).toBe('/ws/messages');
    expect(upstream.handshakes[0]?.headers.authorization).toBe('Bearer test-token');
  });

  it('keeps the tunnel open past the HTTP upstream timeout', async () => {
    const upstream = await echoUpstream();
    const port = await gateway({ messagingUrl: upstreamOf(upstream.port), upstreamTimeoutMs: 50 });

    const result = await handshake(port, '/api/ws/messages');
    if (result.kind !== 'upgraded') throw new Error('expected an upgrade');
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(await echoed(result.socket, 'still here')).toBe('still here');
  });

  it('strips client-controlled identity headers from the handshake', async () => {
    const upstream = await echoUpstream();
    const port = await gateway({ messagingUrl: upstreamOf(upstream.port) });

    await handshake(port, '/api/ws/messages', {
      'X-User-Id': 'forged', 'X-Role': 'SUPERADMIN', 'X-Session-Id': 'forged', 'X-Internal-Api-Key': 'forged',
    });

    const received = upstream.handshakes[0]?.headers;
    expect(received?.['x-user-id']).toBeUndefined();
    expect(received?.['x-role']).toBeUndefined();
    expect(received?.['x-session-id']).toBeUndefined();
    expect(received?.['x-internal-api-key']).toBeUndefined();
  });

  it.each([
    [401, 'Invalid or expired access token'],
    [503, 'Identity service unavailable'],
  ] as const)('answers %s before reaching the service when authentication fails', async (status, error) => {
    const upstream = await echoUpstream();
    const port = await gateway({ messagingUrl: upstreamOf(upstream.port) }, {
      authenticate: async () => { throw new AuthenticationError(status); },
    });

    const result = await handshake(port, '/api/ws/messages');

    expect(result).toMatchObject({ kind: 'response', status });
    if (result.kind === 'response') expect(JSON.parse(result.body)).toEqual({ error });
    expect(upstream.handshakes).toHaveLength(0);
  });

  it('counts handshakes in the rate limit', async () => {
    const upstream = await echoUpstream();
    const port = await gateway({ messagingUrl: upstreamOf(upstream.port), rateLimitMax: 1 });

    expect((await handshake(port, '/api/ws/messages')).kind).toBe('upgraded');
    expect(await handshake(port, '/api/ws/messages')).toMatchObject({ kind: 'response', status: 429 });
    expect(upstream.handshakes).toHaveLength(1);
  });

  it.each([
    '/api/notifications',
    '/api/conversations',
    '/api/internal/users/profiles',
    '/api/ws/other',
    '/ws/messages',
    '/api/health',
  ])('never tunnels %s', async (path) => {
    const upstream = await echoUpstream();
    const port = await gateway({ messagingUrl: upstreamOf(upstream.port), notificationUrl: upstreamOf(upstream.port) });

    const result = await handshake(port, path);

    expect(result.kind).toBe('response');
    expect(upstream.handshakes).toHaveLength(0);
  });

  it('rejects a handshake with another method or protocol', async () => {
    const upstream = await echoUpstream();
    const port = await gateway({ messagingUrl: upstreamOf(upstream.port) });

    expect(await handshake(port, '/api/ws/messages', {}, 'POST')).toMatchObject({ status: 404 });
    expect(await handshake(port, '/api/ws/messages', { Upgrade: 'h2c' })).toMatchObject({ status: 400 });
    expect(upstream.handshakes).toHaveLength(0);
  });

  it('answers 426 to a plain request on the WebSocket route', async () => {
    const port = await gateway();
    const status = await new Promise<number | undefined>((resolve, reject) => {
      httpRequest({ port, path: '/api/ws/messages', host: '127.0.0.1' }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject).end();
    });
    expect(status).toBe(426);
  });

  it('closes the socket when the service is down without affecting other routes', async () => {
    const closed = createServer();
    const unusedPort = await listen(closed);
    await new Promise<void>((resolve) => { servers.pop(); closed.close(() => resolve()); });
    const port = await gateway({ messagingUrl: upstreamOf(unusedPort) });

    await expect(handshake(port, '/api/ws/messages')).rejects.toThrow();

    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    expect(health.status).toBe(200);
  });
});

describe('messaging REST routes', () => {
  const id = '11111111-1111-4111-8111-111111111111';

  it.each([
    ['GET', '/conversations', '/conversations'],
    ['POST', '/conversations/', '/conversations'],
    ['GET', `/conversations/${id}/messages?before=6`, `/conversations/${id}/messages?before=6`],
    ['POST', `/conversations/${id}/messages`, `/conversations/${id}/messages`],
    ['POST', `/conversations/${id}/read`, `/conversations/${id}/read`],
  ])('proxies %s %s', async (method, path, upstreamPath) => {
    let received: string | undefined;
    const upstream = createServer((incoming, response) => {
      received = incoming.url;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{}');
    });
    const port = await gateway({ messagingUrl: upstreamOf(await listen(upstream)) });

    const response = await fetch(`http://127.0.0.1:${port}/api${path}`, { method });

    expect(response.status).toBe(200);
    expect(received).toBe(upstreamPath);
  });

  it.each([
    ['GET', '/conversations/not-a-uuid/messages'],
    ['DELETE', `/conversations/${id}/messages`],
    ['GET', `/conversations/${id}/read`],
  ])('does not expose %s %s', async (method, path) => {
    const port = await gateway();
    expect((await fetch(`http://127.0.0.1:${port}/api${path}`, { method })).status).toBe(404);
  });
});
