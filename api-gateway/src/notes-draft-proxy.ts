import type { RequestHandler } from 'express';
import type { Telemetry } from './observability/telemetry.js';

export const NOTE_DRAFT_RELAYED_STATUSES: readonly number[] = [201, 400, 401, 403, 404, 409, 502, 503];
export const NOTE_DRAFT_ERRORS: ReadonlyMap<number, ReadonlySet<string>> = new Map([
  [400, new Set(['invalid_request'])], [401, new Set(['invalid_token'])], [403, new Set(['private_account'])],
  [404, new Set(['verification_not_found', 'notes_disabled'])], [409, new Set(['draft_already_created'])],
  [502, new Set(['draft_failed'])], [503, new Set(['post_unavailable'])],
]);
export const MAX_DRAFT_RESPONSE_BYTES = 16_384;
// ai-service caps a whole draft at 28 s; this value must always stay above it.
export const NOTES_DRAFT_TIMEOUT_MS = 40_000;

async function readJsonObject(body: ReadableStream<Uint8Array>): Promise<Record<string, unknown> | undefined> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_DRAFT_RESPONSE_BYTES) { try { await reader.cancel(); } catch { /* ignore */ } return undefined; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  } catch { return undefined; }
}

export function notesDraftProxy(target: string, fetcher: typeof fetch = fetch, stopping?: AbortSignal, telemetry?: Telemetry, timeoutMs = NOTES_DRAFT_TIMEOUT_MS): RequestHandler {
  return async (request, response) => {
    if (response.destroyed) return;
    const disconnected = new AbortController();
    const close = () => disconnected.abort();
    response.once('close', close);
    const timer = new AbortController();
    const timeout = setTimeout(() => timer.abort(), timeoutMs);
    const signal = AbortSignal.any([disconnected.signal, ...(stopping ? [stopping] : []), timer.signal]);
    let upstreamStatus = 502;
    try {
      signal.throwIfAborted();
      const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
      const authorization = request.header('Authorization');
      if (authorization) headers.authorization = authorization;
      telemetry?.proxyStart(request, (name, value) => { headers[name] = value; });
      const upstream = await fetcher(`${target}/ai/notes/draft`, { method: 'POST', redirect: 'error', signal, headers, body: JSON.stringify(request.body) });
      upstreamStatus = upstream.status;
      let payload: Record<string, unknown> | undefined;
      if (NOTE_DRAFT_RELAYED_STATUSES.includes(upstream.status) && /^application\/json(?:;|$)/i.test(upstream.headers.get('content-type') ?? '') && upstream.body) {
        payload = await readJsonObject(upstream.body);
      } else { try { await upstream.body?.cancel(); } catch { /* ignore */ } }
      if (disconnected.signal.aborted) return;
      response.set('Cache-Control', 'no-store');
      if (payload && upstream.status === 201) { response.status(201).json(payload); return; }
      if (payload && typeof payload.error === 'string' && NOTE_DRAFT_ERRORS.get(upstream.status)?.has(payload.error)) { response.status(upstream.status).json({ error: payload.error }); return; }
      upstreamStatus = 502;
      response.status(502).json({ error: 'draft_failed' });
    } catch {
      upstreamStatus = 502;
      if (disconnected.signal.aborted) return;
      response.set('Cache-Control', 'no-store').status(502).json({ error: 'draft_failed' });
    } finally { clearTimeout(timeout); telemetry?.proxyEnd(request, upstreamStatus); response.off('close', close); disconnected.abort(); }
  };
}
