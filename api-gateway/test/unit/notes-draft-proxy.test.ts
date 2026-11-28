import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { MAX_DRAFT_RESPONSE_BYTES, NOTE_DRAFT_RELAYED_STATUSES, NOTES_DRAFT_TIMEOUT_MS, notesDraftProxy } from '../../src/notes-draft-proxy.js';
import type { Telemetry } from '../../src/observability/telemetry.js';

const VERIFICATION = '33333333-3333-4333-8333-333333333333';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function mount(fetcher: typeof fetch, timeoutMs?: number, telemetry?: Telemetry) {
  return express().use(express.json()).post('/draft', notesDraftProxy('http://ai-service:3000', fetcher, undefined, telemetry, timeoutMs));
}

describe('notesDraftProxy', () => {
  it('exposes the contract constants', () => {
    expect(NOTE_DRAFT_RELAYED_STATUSES).toEqual([201, 400, 401, 403, 404, 409, 502, 503]);
    expect(MAX_DRAFT_RESPONSE_BYTES).toBe(16_384);
  });
  it('posts only the JWT and body to /ai/notes/draft and relays the 201 JSON', async () => {
    const draft = { draft_id: 'b'.repeat(24), post_id: 'a'.repeat(24), texto: 'Aclaración', fuentes: [{ url: 'https://chequeado.com/x', titulo: 'T' }], expira_en: '2026-11-28T00:00:00.000Z' };
    const fetcher = vi.fn().mockResolvedValue(json(201, draft));
    const response = await request(mount(fetcher)).post('/draft').set('Authorization', 'Bearer jwt').set('X-Internal-Api-Key', 'forged').send({ verificacion_id: VERIFICATION });
    expect(response.status).toBe(201); expect(response.body).toEqual(draft); expect(response.headers['cache-control']).toBe('no-store');
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('http://ai-service:3000/ai/notes/draft');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(init.headers).toEqual({ authorization: 'Bearer jwt', 'content-type': 'application/json', accept: 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ verificacion_id: VERIFICATION });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([[400, 'invalid_request'], [401, 'invalid_token'], [403, 'private_account'], [404, 'verification_not_found'], [404, 'notes_disabled'], [409, 'draft_already_created'], [502, 'draft_failed'], [503, 'post_unavailable']])('relays contract error %s %s', async (status, code) => {
    const response = await request(mount(vi.fn().mockResolvedValue(json(status, { error: code, detail: 'secret' })))).post('/draft').send({ verificacion_id: VERIFICATION });
    expect(response.status).toBe(status); expect(response.body).toEqual({ error: code });
  });
  it.each([
    ['500', () => json(500, { error: 'secret' })],
    ['200', () => json(200, { draft_id: 'secret' })],
    ['html', () => new Response('<p>secret</p>', { status: 201, headers: { 'Content-Type': 'text/html' } })],
    ['invalid json', () => new Response('{secret', { status: 201, headers: { 'Content-Type': 'application/json' } })],
    ['array', () => json(201, ['secret'])],
    ['bad code', () => json(404, { error: 'Not Found <secret>' })],
    ['404 not_found', () => json(404, { error: 'not_found' })],
    ['400 draft_failed', () => json(400, { error: 'draft_failed' })],
    ['oversized', () => json(201, { texto: 'secret'.repeat(3000) })],
  ])('answers 502 draft_failed for an unexpected upstream answer (%s)', async (_name, make) => {
    const response = await request(mount(vi.fn().mockResolvedValue(make()))).post('/draft').send({ verificacion_id: VERIFICATION });
    expect(response.status).toBe(502); expect(response.body).toEqual({ error: 'draft_failed' }); expect(response.text).not.toContain('secret');
  });
  it('answers 502 draft_failed on network errors and timeouts, aborting the upstream', async () => {
    let signal: AbortSignal | undefined;
    const hanging = vi.fn((_url, init) => { signal = init.signal; return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('secret')))); });
    expect((await request(mount(hanging, 25)).post('/draft').send({ verificacion_id: VERIFICATION })).body).toEqual({ error: 'draft_failed' });
    expect(signal?.aborted).toBe(true);
    expect((await request(mount(vi.fn().mockRejectedValue(new Error('secret')))).post('/draft').send({ verificacion_id: VERIFICATION })).status).toBe(502);
  });
  it('does not abort a 35 s upstream and aborts at NOTES_DRAFT_TIMEOUT_MS', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      expect(NOTES_DRAFT_TIMEOUT_MS).toBe(40_000);
      let signal: AbortSignal | undefined; let finish!: (r: Response) => void;
      const slow = vi.fn((_url, init) => { signal = init.signal; return new Promise<Response>((resolve) => { finish = resolve; }); });
      const pending = request(mount(slow as unknown as typeof fetch)).post('/draft').send({ verificacion_id: VERIFICATION }).then((r) => r);
      await vi.waitFor(() => expect(slow).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(35_000);
      expect(signal?.aborted).toBe(false);
      finish(json(201, { draft_id: 'b'.repeat(24) }));
      expect((await pending).status).toBe(201);
      const hanging = vi.fn((_url, init) => { signal = init.signal; return new Promise<Response>((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('timeout')))); });
      const late = request(mount(hanging as unknown as typeof fetch)).post('/draft').send({ verificacion_id: VERIFICATION }).then((r) => r);
      await vi.waitFor(() => expect(hanging).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(39_000); expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000); expect(signal?.aborted).toBe(true);
      expect((await late).body).toEqual({ error: 'draft_failed' });
    } finally { vi.useRealTimers(); }
  });
  it('cancels the upstream when the client disconnects', async () => {
    let signal: AbortSignal | undefined;
    const hanging = vi.fn((_url, init) => { signal = init.signal; return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('gone')))); });
    const server = mount(hanging as unknown as typeof fetch).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    try {
      const body = JSON.stringify({ verificacion_id: VERIFICATION });
      const req = http.request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path: '/draft', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } });
      req.on('error', () => {});
      req.end(body);
      await vi.waitFor(() => expect(hanging).toHaveBeenCalled());
      req.destroy();
      await vi.waitFor(() => expect(signal?.aborted).toBe(true));
      expect(hanging).toHaveBeenCalledTimes(1);
    } finally { server.close(); server.closeAllConnections(); }
  });
  it('reports the upstream status to telemetry', async () => {
    const telemetry = { proxyStart: vi.fn((_r, set: (n: string, v: string) => void) => set('traceparent', 'server-trace')), proxyEnd: vi.fn() } as unknown as Telemetry;
    const ok = vi.fn().mockResolvedValue(json(201, { draft_id: 'b'.repeat(24) }));
    await request(mount(ok, undefined, telemetry)).post('/draft').send({ verificacion_id: VERIFICATION });
    expect(ok.mock.calls[0]![1].headers.traceparent).toBe('server-trace');
    expect(telemetry.proxyEnd).toHaveBeenCalledWith(expect.anything(), 201);
    await request(mount(vi.fn().mockRejectedValue(new Error('x')), undefined, telemetry)).post('/draft').send({ verificacion_id: VERIFICATION });
    expect(telemetry.proxyEnd).toHaveBeenLastCalledWith(expect.anything(), 502);
  });
  it('answers 502 without calling upstream when already stopping', async () => {
    const fetcher = vi.fn();
    const app = express().use(express.json()).post('/draft', notesDraftProxy('http://ai-service:3000', fetcher as unknown as typeof fetch, AbortSignal.abort()));
    const response = await request(app).post('/draft').send({ verificacion_id: VERIFICATION });
    expect(response.status).toBe(502); expect(fetcher).not.toHaveBeenCalled();
  });
});
