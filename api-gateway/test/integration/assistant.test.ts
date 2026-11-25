import { createServer, type RequestListener, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

const secret = 's'.repeat(32);
const sub = '550e8400-e29b-41d4-a716-446655440000';
const sid = '550e8400-e29b-41d4-a716-446655440001';
const path = '/api/ai/assistant';
const progress = 'event: progreso\ndata: {"fase":"buscando","request_id":"550e8400-e29b-41d4-a716-446655440002"}\n\n';
const result = 'event: resultado\ndata: {"tipo":"explorar","resumen":null,"posts":[],"afirmaciones":[]}\n\n';
const end = 'event: fin\ndata: {}\n\n';
const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function listen(server: ReturnType<typeof createServer>) {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function setup(onAssistant: RequestListener) {
  const state = { active: true, identityAvailable: true, lookups: 0, forwarded: 0 };
  const identityUrl = await listen(createServer(async (request, response) => {
    state.lookups++;
    expect(request.url).toBe('/internal/auth/session-state');
    expect(request.headers['x-internal-api-key']).toBe('test-internal-key');
    let body = '';
    for await (const chunk of request) body += chunk;
    expect(JSON.parse(body)).toEqual({ sub, sid });
    response.writeHead(state.identityAvailable ? 200 : 503, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ active: state.active, sub, sid, role: 'USER' }));
  }));
  const aiUrl = await listen(createServer((request, response) => {
    state.forwarded++;
    onAssistant(request, response);
  }));
  const app = createApp(loadConfig({
    JWT_SECRET: secret, INTERNAL_API_KEY: 'test-internal-key', IDENTITY_SERVICE_URL: identityUrl,
    ASSISTANT_ENABLED: 'true', AI_SERVICE_URL: aiUrl, ASSISTANT_REDIS_URL: 'redis://fixture.invalid',
  }), { assistantQuota: { consume: async () => ({ allowed: true, retryAfter: 60 }), close() {} } });
  const gateway = await listen(createServer(app));
  const jwt = await new SignJWT({ sub, sid, role: 'USER' }).setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt().setExpirationTime('60s').sign(new TextEncoder().encode(secret));
  const authorization = `Bearer ${jwt}`;
  const ask = (options: RequestInit = {}, suffix = '') => fetch(`${gateway}${path}${suffix}`, {
    method: 'POST',
    body: JSON.stringify({ pregunta: '¿Qué se publicó?' }),
    headers: { authorization, 'content-type': 'application/json', accept: 'text/event-stream' },
    signal: AbortSignal.timeout(3000),
    ...options,
  });
  return { ask, authorization, gateway, state };
}

async function readFrames(reader: ReadableStreamDefaultReader<Uint8Array>, count = 1) {
  const decoder = new TextDecoder();
  let data = '';
  while (data.split('\n\n').length <= count) {
    const next = await reader.read();
    if (next.done) throw new Error('The stream ended before a complete SSE frame');
    data += decoder.decode(next.value, { stream: true });
  }
  return data;
}

describe('Explore over the real Gateway proxy', () => {
  it('forwards the authenticated POST and delivers progress before the result is available', async () => {
    let upstream: ServerResponse | undefined;
    let forwarded: unknown;
    const { ask, authorization, state } = await setup(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      forwarded = { method: request.method, path: request.url, headers: request.headers, body };
      upstream = response;
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'public' });
      response.write(progress);
    });
    const response = await ask({ headers: {
      authorization, 'content-type': 'application/json', accept: 'text/event-stream',
      'x-user-id': 'untrusted', 'x-internal-api-key': 'untrusted',
    } }, '/?ignored=value');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-accel-buffering')).toBe('no');
    expect(state.lookups).toBe(1);
    expect(forwarded).toMatchObject({
      method: 'POST', path: '/ai/assistant', body: JSON.stringify({ pregunta: '¿Qué se publicó?' }),
      headers: { authorization, 'content-type': 'application/json', accept: 'text/event-stream' },
    });
    expect(forwarded).not.toHaveProperty('headers.x-user-id');
    expect(forwarded).not.toHaveProperty('headers.x-internal-api-key');

    const reader = response.body!.getReader();
    expect(await readFrames(reader)).toBe(progress);
    upstream!.end(result + end);
    expect(await readFrames(reader, 2)).toBe(result + end);
    expect((await reader.read()).done).toBe(true);
  });

  it('fails closed for missing credentials, inactive sessions and unavailable Identity', async () => {
    const { ask, state } = await setup((_request, response) => response.end());
    expect((await ask({ headers: {} })).status).toBe(401);
    expect(state.lookups).toBe(0);
    state.active = false;
    expect((await ask()).status).toBe(401);
    state.identityAvailable = false;
    expect((await ask()).status).toBe(503);
    expect(state.lookups).toBe(2);
    expect(state.forwarded).toBe(0);
  });

  it.each([false, true])('cancels upstream when a client disconnects (headers already sent: %s)', async (headersSent) => {
    let closed = false;
    const { ask, state } = await setup((request, response) => {
      request.resume();
      response.once('close', () => { closed = true; });
      if (headersSent) {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        response.write(progress);
      }
    });
    const controller = new AbortController();
    const pending = ask({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]) });
    // Attach a rejection handler before aborting a request without response headers.
    const settled = pending.catch((error: unknown) => error);
    if (headersSent) expect(await readFrames((await pending).body!.getReader())).toBe(progress);
    await expect.poll(() => state.forwarded).toBe(1);
    controller.abort();
    await settled;
    await expect.poll(() => closed).toBe(true);
  });

  it('terminates a truncated SSE response and keeps unrelated routes available', async () => {
    let upstream: ServerResponse | undefined;
    const { ask, gateway } = await setup((request, response) => {
      request.resume();
      upstream = response;
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write(progress);
    });
    const reader = (await ask()).body!.getReader();
    expect(await readFrames(reader)).toBe(progress);
    upstream!.destroy();
    // Node's fetch may report a truncated connection as EOF or as a transport error.
    const lastRead = await reader.read().catch((error: unknown) => {
      expect(error).toBeInstanceOf(TypeError);
      return { done: true };
    });
    if (!lastRead.done) {
      expect(new TextDecoder().decode(lastRead.value)).toContain('event: error');
      expect((await reader.read()).done).toBe(true);
    }
    expect((await fetch(`${gateway}/api/health`)).status).toBe(200);
  });
});
