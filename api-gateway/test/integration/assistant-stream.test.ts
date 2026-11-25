import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
const servers: Server[] = [];
afterEach(async () => { for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); } });
async function listen(server: Server) {
  servers.push(server); await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function setup() {
  const closed = vi.fn(), calls = vi.fn();
  const upstream = await listen(createServer((req, res) => {
    calls(req.url, req.headers.authorization);
    res.on('close', closed);
    const timer = setTimeout(() => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('event: progreso\ndata: {"fase":"pensando"}\n\n'); }, 100);
    res.on('close', () => clearTimeout(timer));
  }));
  const config = loadConfig({ JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test', ASSISTANT_ENABLED: 'true', ASSISTANT_REDIS_URL: 'redis://localhost', AI_SERVICE_URL: upstream, UPSTREAM_TIMEOUT_MS: '25' });
  const app = createApp(config, { authenticate: async () => '11111111-1111-4111-8111-111111111111', assistantQuota: { consume: async () => ({ allowed: true, retryAfter: 10 }), close() {} } });
  const base = await listen(createServer(app));
  return { app, base, closed, calls };
}
describe('real SSE transport lifecycle', () => {
  it('outlives the normal upstream timeout and cancels upstream on client disconnect', async () => {
    const { base, closed, calls } = await setup();
    const cancellation = new AbortController();
    const response = await fetch(base + '/api/ai/assistant', { method: 'POST', signal: cancellation.signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic' }, body: '{"pregunta":"hola"}' });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader(); expect((await reader.read()).done).toBe(false);
    cancellation.abort(); await reader.cancel().catch(() => {});
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(calls).toHaveBeenCalledTimes(1); expect(calls).toHaveBeenCalledWith('/ai/assistant','Bearer synthetic');
  });
  it('cancels model transport on Gateway shutdown with a terminal SSE error', async () => {
    const { app, base, closed } = await setup();
    const response = await fetch(base + '/api/ai/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pregunta":"hola"}' });
    app.emit('gateway:shutdown');
    const text = await response.text(); expect(text).toContain('event: error'); expect(text).not.toContain('event: fin');
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
  });
});
