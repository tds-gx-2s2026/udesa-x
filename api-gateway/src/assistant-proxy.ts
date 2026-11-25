import type { RequestHandler } from 'express';
import { once } from 'node:events';
import type { Telemetry } from './observability/telemetry.js';

// The assistant has a separate, bounded streaming transport. It never retries a
// POST and cancels the upstream/model work when the client closes the response.
export function assistantProxy(target: string, fetcher = fetch, stopping?: AbortSignal, telemetry?: Telemetry): RequestHandler {
  return async (request, response) => {
    if (response.destroyed) return;
    const disconnected = new AbortController();
    const close = () => disconnected.abort();
    response.once('close', close);
    const signal = AbortSignal.any([disconnected.signal, ...(stopping ? [stopping] : []), AbortSignal.timeout(50_000)]);
    let upstreamStatus = 502;
    try {
      signal.throwIfAborted();
      const headers: Record<string, string> = { authorization: request.header('Authorization')!, 'content-type': 'application/json', accept: 'text/event-stream' };
      telemetry?.proxyStart(request, (name, value) => { headers[name] = value; });
      const upstream = await fetcher(`${target}/ai/assistant`, {
        method: 'POST', redirect: 'error', signal,
        headers,
        body: JSON.stringify(request.body),
      });
      upstreamStatus = upstream.status;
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
        response.end('event: error\ndata: {"code":"assistant_unavailable"}\n\n');
      } else response.status(502).json({ error: 'Assistant unavailable' });
    } finally { telemetry?.proxyEnd(request, upstreamStatus); response.off('close', close); disconnected.abort(); }
  };
}
