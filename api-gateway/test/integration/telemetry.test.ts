import { afterEach, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import request from 'supertest';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createTelemetry, type Telemetry } from '../../src/observability/telemetry.js';

let collector: Server;
let telemetry: Telemetry | undefined;
afterEach(async () => { await telemetry?.shutdown(); await new Promise<void>((resolve) => collector.close(() => resolve())); });

it('exports the three OTLP protobuf signals to a local receiver and preserves API behavior during an outage', async () => {
  const paths: string[] = [];
  const payloads: Buffer[] = [];
  let offline = false;
  collector = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      paths.push(req.url!);
      payloads.push(Buffer.concat(chunks));
      expect(req.headers['content-type']).toBe('application/x-protobuf');
      expect(req.headers.authorization).toBe('Basic dGVzdDp0ZXN0');
      res.writeHead(offline ? 503 : 200, { 'Content-Type': 'application/x-protobuf' });
      res.end();
    });
  });
  await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
  const address = collector.address();
  if (!address || typeof address === 'string') throw new Error('No local receiver port');
  const url = `http://127.0.0.1:${address.port}`;
  const options = (signal: string) => ({ url: `${url}/v1/${signal}`, headers: { Authorization: 'Basic dGVzdDp0ZXN0' }, timeoutMillis: 200 });
  telemetry = createTelemetry({ OTEL_ENABLED: 'true', OTEL_EXPORTER_OTLP_ENDPOINT: 'https://cloud.example/otlp',
    OTEL_EXPORTER_OTLP_AUTHORIZATION: 'Basic dGVzdDp0ZXN0', OTEL_TRACES_SAMPLER_ARG: '1' }, {
    stdout: { write: () => {} },
    spans: new OTLPTraceExporter(options('traces')), metrics: new OTLPMetricExporter(options('metrics')), logs: new OTLPLogExporter(options('logs')),
  });
  const config = loadConfig({ JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'private-api-key' });
  const app = createApp(config, { telemetry });
  expect((await request(app).get('/api/posts/feed?email=secret@example.com').set('Authorization', 'Bearer private-token')).status).toBe(401);
  await telemetry!.flush();
  expect(new Set(paths)).toEqual(new Set(['/v1/traces', '/v1/metrics', '/v1/logs']));
  for (const payload of payloads) {
    expect(payload.byteLength).toBeGreaterThan(0);
    for (const secret of ['secret@example.com', 'private-token', 'private-api-key']) expect(payload.includes(Buffer.from(secret))).toBe(false);
  }
  offline = true;
  expect((await request(app).get('/api/posts/feed')).status).toBe(401);
  expect((await request(app).get('/unknown')).status).toBe(404);
  await telemetry!.flush(); // Failed exports must not reject or change business responses.
});
