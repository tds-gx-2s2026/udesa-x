import type { RequestHandler, Response as ExpressResponse } from 'express';
import { once } from 'node:events';
import type { Telemetry } from './observability/telemetry.js';

const STREAM_TIMEOUT_MS = 50_000;
const FEEDBACK_MAX_RESPONSE_BYTES = 16_384;
const FEEDBACK_CLIENT_ERROR_STATUSES = new Set([400, 401, 403, 404, 429]);

// The assistant has a separate, bounded streaming transport. It never retries a
// POST and cancels the upstream/model work when the client closes the response.
export function assistantProxy(
  target: string,
  fetcher = fetch,
  stopping?: AbortSignal,
  telemetry?: Telemetry,
  upstreamTimeoutMs = 30_000,
): RequestHandler {
  return async (request, response) => {
    if (response.destroyed) return;
    const isFeedback = request.url === '/ai/assistant/feedback';
    const disconnected = new AbortController();
    const close = () => disconnected.abort();
    response.once('close', close);
    const timeoutMs = isFeedback ? upstreamTimeoutMs : STREAM_TIMEOUT_MS;
    const signal = AbortSignal.any([disconnected.signal, ...(stopping ? [stopping] : []), AbortSignal.timeout(timeoutMs)]);
    let upstreamStatus = 502;
    try {
      signal.throwIfAborted();
      const authorization = request.header('Authorization');
      const headers: Record<string, string> = {
        ...(authorization ? { authorization } : {}),
        'content-type': 'application/json',
        accept: isFeedback ? 'application/json' : 'text/event-stream',
      };
      telemetry?.proxyStart(request, (name, value) => { headers[name] = value; });
      const upstream = await fetcher(`${target}${isFeedback ? '/ai/assistant/feedback' : '/ai/assistant'}`, {
        method: 'POST', redirect: 'error', signal,
        headers,
        body: JSON.stringify(request.body),
      });
      upstreamStatus = upstream.status;
      if (isFeedback) {
        await forwardFeedbackResponse(upstream, response);
        return;
      }
      if (upstream.status !== 200 || !/^text\/event-stream(?:;|$)/i.test(upstream.headers.get('content-type') ?? '') || !upstream.body) {
        await upstream.body?.cancel();
        const status = [401, 403, 429, 503].includes(upstream.status) ? upstream.status : 502;
        response.status(status).json({ error: status === 401 ? 'Invalid or expired access token' : 'Assistant unavailable' });
        return;
      }
      response.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      response.flushHeaders();
      const reader = upstream.body.getReader();
      try {
        let bytes = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 524_288) throw new Error('Assistant stream exceeded limit');
          if (!response.write(value)) await once(response, 'drain', { signal });
        }
        response.end();
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    } catch {
      upstreamStatus = 502;
      if (disconnected.signal.aborted) return;
      if (response.headersSent) {
        if (!isFeedback) response.end('event: error\ndata: {"code":"assistant_unavailable"}\n\n');
      } else response.status(502).json({ error: 'Assistant unavailable' });
    } finally { telemetry?.proxyEnd(request, upstreamStatus); response.off('close', close); disconnected.abort(); }
  };
}

async function forwardFeedbackResponse(upstream: globalThis.Response, response: ExpressResponse): Promise<void> {
  if (upstream.status === 204) {
    await upstream.body?.cancel().catch(() => {});
    response.status(204).end();
    return;
  }
  if (!FEEDBACK_CLIENT_ERROR_STATUSES.has(upstream.status)) {
    await upstream.body?.cancel().catch(() => {});
    response.status(502).json({ error: 'Assistant unavailable' });
    return;
  }
  const text = await readBoundedText(upstream);
  if (text.trim().length === 0) {
    response.status(upstream.status).end();
    return;
  }
  const parsed = parseJsonObject(text);
  if (parsed) {
    response.status(upstream.status).json(parsed);
    return;
  }
  response.status(upstream.status).json({
    error: upstream.status === 401 ? 'Invalid or expired access token' : 'Assistant feedback rejected',
  });
}

async function readBoundedText(upstream: globalThis.Response): Promise<string> {
  if (!upstream.body) return '';
  const reader = upstream.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > FEEDBACK_MAX_RESPONSE_BYTES) throw new Error('Assistant feedback response exceeded limit');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}
