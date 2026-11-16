import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, createUpgradeHandler, type AppDependencies } from '../../src/app.js';
import { AuthenticationError } from '../../src/auth.js';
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
  corsOrigins: [],
  rateLimitWindowMs: 60_000,
  rateLimitMax: 100,
  mediaRateLimitMax: 1000,
  upstreamTimeoutMs: 100,
  requestTimeoutMs: 900_000,
};

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  }));
});

interface Tunneled { url?: string; headers: IncomingHttpHeaders }

// Replaces the HTTP proxy: it accepts the handshake and records what would reach the service.
function fakeProxies(tunneled: Tunneled[], httpCalls: string[]) {
  const handler = Object.assign(
    (request: IncomingMessage, response: { end: () => void }) => {
      httpCalls.push(request.url ?? '');
      response.end();
    },
    {
      upgrade: (request: IncomingMessage, socket: Duplex) => {
        tunneled.push({ url: request.url, headers: request.headers });
        socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
      },
    },
  );
  const services: ServiceName[] = ['identity', 'post', 'social', 'notification', 'messaging'];
  return Object.fromEntries(services.map((service) => [service, handler])) as unknown as AppDependencies['proxies'];
}

async function gateway(overrides: Partial<GatewayConfig> = {}, dependencies: AppDependencies = {}) {
  const tunneled: Tunneled[] = [];
  const httpCalls: string[] = [];
  const app = createApp({ ...config, ...overrides }, {
    authenticate: async () => {},
    proxies: fakeProxies(tunneled, httpCalls),
    ...dependencies,
  });
  const server = createServer(app);
  server.on('upgrade', createUpgradeHandler(app));
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, tunneled, httpCalls };
}

function handshake(port: number, path: string, headers: Record<string, string> = {}, method = 'GET') {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const outgoing = httpRequest({
      port, path, method, host: '127.0.0.1',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', ...headers },
    });
    outgoing.on('upgrade', (response, socket) => {
      socket.destroy();
      resolve({ status: response.statusCode ?? 0, body: '' });
    });
    outgoing.on('response', (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

describe('createUpgradeHandler', () => {
  it('hands the allowed route to the proxy with the rewritten path and without the query', async () => {
    const { port, tunneled, httpCalls } = await gateway();

    const result = await handshake(port, '/api/ws/messages/?token=leak', { Authorization: 'Bearer test-token' });

    expect(result.status).toBe(101);
    expect(tunneled.map((entry) => entry.url)).toEqual(['/ws/messages']);
    expect(tunneled[0]?.headers.authorization).toBe('Bearer test-token');
    expect(httpCalls).toEqual([]);
  });

  it('strips client-controlled identity headers before the proxy', async () => {
    const { port, tunneled } = await gateway();

    await handshake(port, '/api/ws/messages', { 'X-User-Id': 'forged', 'X-Role': 'SUPERADMIN', 'X-Internal-Api-Key': 'forged' });

    expect(tunneled[0]?.headers['x-user-id']).toBeUndefined();
    expect(tunneled[0]?.headers['x-role']).toBeUndefined();
    expect(tunneled[0]?.headers['x-internal-api-key']).toBeUndefined();
  });

  it.each([
    [401, 'Invalid or expired access token'],
    [403, 'Forbidden'],
    [503, 'Identity service unavailable'],
  ] as const)('writes %s to the socket when authentication fails', async (status, error) => {
    const authenticate = vi.fn(async () => { throw new AuthenticationError(status); });
    const { port, tunneled } = await gateway({}, { authenticate });

    const result = await handshake(port, '/api/ws/messages', { Authorization: 'Bearer test-token' });

    expect(result.status).toBe(status);
    expect(JSON.parse(result.body)).toEqual({ error });
    expect(authenticate).toHaveBeenCalledOnce();
    expect(tunneled).toEqual([]);
  });

  it('counts handshakes in the rate limit', async () => {
    const { port, tunneled } = await gateway({ rateLimitMax: 1 });

    expect((await handshake(port, '/api/ws/messages')).status).toBe(101);
    expect((await handshake(port, '/api/ws/messages')).status).toBe(429);
    expect(tunneled).toHaveLength(1);
  });

  it.each([
    '/api/notifications',
    '/api/conversations',
    '/api/internal/users/profiles',
    '/api/ws/other',
    '/ws/messages',
  ])('never tunnels %s', async (path) => {
    const { port, tunneled, httpCalls } = await gateway();

    expect((await handshake(port, path)).status).toBe(404);
    expect(tunneled).toEqual([]);
    expect(httpCalls).toEqual([]);
  });

  it('rejects another method on the WebSocket route', async () => {
    const { port, tunneled } = await gateway();

    expect((await handshake(port, '/api/ws/messages', {}, 'POST')).status).toBe(404);
    expect(tunneled).toEqual([]);
  });

  it('rejects another upgrade protocol without entering the app', async () => {
    const authenticate = vi.fn(async () => {});
    const { port, tunneled } = await gateway({}, { authenticate });

    expect((await handshake(port, '/api/ws/messages', { Upgrade: 'h2c' })).status).toBe(400);
    expect(authenticate).not.toHaveBeenCalled();
    expect(tunneled).toEqual([]);
  });

  it('answers 426 to a plain request on the WebSocket route', async () => {
    const { port, tunneled, httpCalls } = await gateway();

    const response = await fetch(`http://127.0.0.1:${port}/api/ws/messages`);

    expect(response.status).toBe(426);
    expect(response.headers.get('upgrade')).toBe('websocket');
    expect(tunneled).toEqual([]);
    expect(httpCalls).toEqual([]);
  });

  it('keeps sending plain requests to the HTTP proxy', async () => {
    const { port, tunneled, httpCalls } = await gateway();

    expect((await fetch(`http://127.0.0.1:${port}/api/conversations?limit=5`)).status).toBe(200);
    expect(httpCalls).toEqual(['/conversations?limit=5']);
    expect(tunneled).toEqual([]);
  });
});
