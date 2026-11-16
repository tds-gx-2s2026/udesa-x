import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-node';
import { InMemoryLogRecordExporter } from '@opentelemetry/sdk-logs';
import { AggregationTemporality, InMemoryMetricExporter } from '@opentelemetry/sdk-metrics';
import { createApp, createUpgradeHandler } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createTelemetry, type Telemetry } from '../../src/observability/telemetry.js';

// Real Gateway and upstream HTTP servers, with the telemetry SDK exporting to memory: the
// handshake goes through `proxyReqWs`, not `proxyReq`, and its synthetic response never finishes.

const env = { OTEL_ENABLED: 'true', OTEL_EXPORTER_OTLP_ENDPOINT: 'https://example.invalid/otlp',
  OTEL_EXPORTER_OTLP_AUTHORIZATION: 'Basic dGVzdDp0ZXN0', OTEL_TRACES_SAMPLER_ARG: '1' };
const CLIENT_TRACEPARENT = '00-11111111111111111111111111111111-2222222222222222-01';

const servers: Server[] = [];
const sockets: Duplex[] = [];
let telemetry: Telemetry | undefined;

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(servers.splice(0).map((server) => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  }));
  await telemetry?.shutdown();
  telemetry = undefined;
});

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type Answer = 'accept' | 'reject' | 'hang';

async function upstream(answer: Answer) {
  const handshakes: IncomingHttpHeaders[] = [];
  const server = createServer((_request, response) => { response.writeHead(500).end(); });
  server.on('upgrade', (request, socket: Duplex) => {
    sockets.push(socket);
    handshakes.push(request.headers);
    if (answer === 'accept') {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
      socket.pipe(socket);
    } else if (answer === 'reject') {
      socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    }
  });
  return { handshakes, url: await listen(server) };
}

async function gateway(messagingUrl: string) {
  const spans = new InMemorySpanExporter();
  const logs = new InMemoryLogRecordExporter();
  const metrics = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  telemetry = createTelemetry(env, { spans, logs, metrics, stdout: { write: () => {} } });
  const config = loadConfig({ JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'private-api-key', MESSAGING_SERVICE_URL: messagingUrl });
  const app = createApp(config, { telemetry, authenticate: async () => {} });
  const server = createServer(app);
  server.on('upgrade', createUpgradeHandler(app));
  const port = Number(new URL(await listen(server)).port);
  return { port, spans, logs };
}

type Result = { kind: 'upgraded'; socket: Duplex } | { kind: 'response'; status: number } | { kind: 'error' };

function handshake(port: number): Promise<Result> {
  return new Promise((resolve) => {
    const outgoing = httpRequest({ port, path: '/api/ws/messages', host: '127.0.0.1',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', Authorization: 'Bearer test-token', traceparent: CLIENT_TRACEPARENT } });
    outgoing.on('upgrade', (_response, socket) => { sockets.push(socket); resolve({ kind: 'upgraded', socket }); });
    outgoing.on('response', (response) => { response.resume(); resolve({ kind: 'response', status: response.statusCode ?? 0 }); });
    outgoing.on('error', () => resolve({ kind: 'error' }));
    outgoing.end();
  });
}

async function closeAndFlush(socket?: Duplex) {
  socket?.destroy();
  // The client closing the tunnel used to turn the handshake into a 499: give it time to happen.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await telemetry!.flush();
}

function records(logs: InMemoryLogRecordExporter) {
  return logs.getFinishedLogRecords().map((record) => JSON.parse(String(record.body)));
}

describe('WebSocket handshake telemetry', () => {
  it('records the 101 once and forwards the Gateway trace context, even after the tunnel closes', async () => {
    const messaging = await upstream('accept');
    const { port, spans, logs } = await gateway(messaging.url);

    const result = await handshake(port);
    expect(result.kind).toBe('upgraded');
    await closeAndFlush(result.kind === 'upgraded' ? result.socket : undefined);

    expect(records(logs)).toEqual([expect.objectContaining({ route: '/api/ws/messages', status: 101, level: 'info' })]);
    const finished = spans.getFinishedSpans();
    expect(finished.map((span) => span.name).sort()).toEqual(['GET /api/ws/messages', 'Proxy upstream request']);
    for (const span of finished) {
      expect(span.attributes['http.response.status_code']).toBe(101);
      expect(span.status.code).not.toBe(2);
    }

    const traceparent = String(messaging.handshakes[0]?.traceparent);
    const proxySpan = finished.find((span) => span.name === 'Proxy upstream request')!;
    expect(traceparent).not.toBe(CLIENT_TRACEPARENT);
    expect(traceparent.split('-')[1]).toBe(proxySpan.spanContext().traceId);
    expect(traceparent.split('-')[2]).toBe(proxySpan.spanContext().spanId);
    expect(messaging.handshakes[0]?.['x-request-id']).toBe(records(logs)[0].request_id);
  });

  it('records the status of a handshake the service rejects', async () => {
    const messaging = await upstream('reject');
    const { port, spans, logs } = await gateway(messaging.url);

    expect(await handshake(port)).toEqual({ kind: 'response', status: 403 });
    await closeAndFlush();

    expect(records(logs)).toEqual([expect.objectContaining({ status: 403, level: 'warn' })]);
    expect(spans.getFinishedSpans().map((span) => span.attributes['http.response.status_code'])).toEqual([403, 403]);
  });

  it('records a 502 error when the service is down', async () => {
    const closed = createServer();
    const url = await listen(closed);
    servers.pop();
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const { port, spans, logs } = await gateway(url);

    expect((await handshake(port)).kind).toBe('error');
    await closeAndFlush();

    expect(records(logs)).toEqual([expect.objectContaining({ status: 502, level: 'error' })]);
    const finished = spans.getFinishedSpans();
    expect(finished).toHaveLength(2);
    for (const span of finished) expect(span.status.code).toBe(2);
  });

  it('still records 499 when the client leaves before the service answers', async () => {
    const messaging = await upstream('hang');
    const { port, logs } = await gateway(messaging.url);

    const client = httpRequest({ port, path: '/api/ws/messages', host: '127.0.0.1',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket' } });
    client.on('error', () => {});
    client.end();
    await expect.poll(() => messaging.handshakes.length).toBe(1);
    // A reset, not a FIN: the HTTP server keeps half-open sockets open.
    client.socket?.resetAndDestroy();
    await closeAndFlush();

    expect(records(logs).map((record) => record.status)).toEqual([499]);
  });
});
