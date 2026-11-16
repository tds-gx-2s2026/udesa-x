import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-node';
import { InMemoryLogRecordExporter } from '@opentelemetry/sdk-logs';
import { AggregationTemporality, InMemoryMetricExporter } from '@opentelemetry/sdk-metrics';
import { createTelemetry, routeTemplate, telemetryConfig, type Telemetry } from '../../src/observability/telemetry.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

const env = { OTEL_ENABLED: 'true', OTEL_EXPORTER_OTLP_ENDPOINT: 'https://example.invalid/otlp',
  OTEL_EXPORTER_OTLP_AUTHORIZATION: 'Basic dGVzdDp0ZXN0', OTEL_TRACES_SAMPLER_ARG: '1' };
const sub = 'd4ee26e1-60ad-4c60-8f7f-24dcd3be0347';
const sid = '5ea6c58f-7c8b-4cc4-9fd7-66135ce25f71';
const key = 'x'.repeat(32);
let telemetry: Telemetry | undefined;
let upstream: Server | undefined;
afterEach(async () => { await telemetry?.shutdown(); telemetry = undefined; await new Promise<void>((resolve) => upstream ? upstream.close(() => resolve()) : resolve()); upstream = undefined; });
function memory() {
  const spans = new InMemorySpanExporter();
  const logs = new InMemoryLogRecordExporter();
  const metrics = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  telemetry = createTelemetry(env, { spans, logs, metrics, stdout: { write: () => {} } });
  return { spans, logs, metrics };
}
function config(url = 'http://127.0.0.1:1') {
  return loadConfig({ JWT_SECRET: key, INTERNAL_API_KEY: 'private-api-key', IDENTITY_SERVICE_URL: url, POST_SERVICE_URL: url,
    SOCIAL_SERVICE_URL: url, NOTIFICATION_SERVICE_URL: url });
}

describe('telemetry config and route templates', () => {
  it('stays disabled until explicitly enabled', () => { expect(createTelemetry({})).toBeUndefined(); });
  it.each(['', 'not-a-url', 'http://cloud.example', 'https://user:secret@cloud.example', 'https://cloud.example?q=secret', 'https://cloud.example/#secret'])('rejects an unsafe endpoint without echoing secrets: %s', (endpoint) => {
    expect(() => telemetryConfig({ ...env, OTEL_EXPORTER_OTLP_ENDPOINT: endpoint })).toThrow();
  });
  it.each(['', 'Bearer secret', 'Basic secret\n'])('rejects malformed authorization', (authorization) => {
    expect(() => telemetryConfig({ ...env, OTEL_EXPORTER_OTLP_AUTHORIZATION: authorization })).toThrow('authorization');
  });
  it.each(['-0.1', '1.1', 'bad'])('rejects invalid ratios', (ratio) => {
    expect(() => telemetryConfig({ ...env, OTEL_TRACES_SAMPLER_ARG: ratio })).toThrow('sampling');
  });
  it('defaults to 100 percent for initial validation and removes trailing endpoint slash', () => {
    expect(telemetryConfig({ ...env, OTEL_TRACES_SAMPLER_ARG: undefined, OTEL_EXPORTER_OTLP_ENDPOINT: 'https://cloud.example/otlp/' })).toMatchObject({ endpoint: 'https://cloud.example/otlp', ratio: 1 });
  });
  it('never labels metrics with dynamic identifiers', () => {
    expect(routeTemplate('GET', '/api/posts/trending')).toBe('/api/posts/trending');
    expect(routeTemplate('GET', '/api/posts/for-you')).toBe('/api/posts/for-you');
    expect(routeTemplate('GET', '/api/posts/private-post-id')).toBe('/api/posts/:id');
    expect(routeTemplate('OPTIONS', '/api/posts/feed')).toBe('/api/posts/feed');
    expect(routeTemplate('GET', '/api/health')).toBe('/api/health');
    expect(routeTemplate('GET', '/unexpected/private-email')).toBe('unmatched');
    expect(routeTemplate('GET', '/api/unknown/private-email')).toBe('unmatched');
  });
});

describe('gateway signals', () => {
  it('correlates server, Identity and proxy, replacing untrusted context and omitting PII', async () => {
    const memoryExport = memory();
    const received: string[] = [];
    upstream = createServer((req, res) => {
      received.push(String(req.headers.traceparent));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(req.url === '/internal/auth/session-state' ? { active: true, sub, sid, role: 'USER' } : { ok: true }));
    });
    await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve));
    const address = upstream.address();
    if (!address || typeof address === 'string') throw new Error('No local port');
    const app = createApp(config(`http://127.0.0.1:${address.port}`), { telemetry });
    const token = await new SignJWT({ sub, sid, role: 'USER' }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(key));
    const response = await request(app).get('/api/posts/feed?email=private@example.com').set('Authorization', `Bearer ${token}`)
      .set('x-request-id', 'private-client-id').set('traceparent', '00-11111111111111111111111111111111-2222222222222222-01').set('baggage', 'password=private-value');
    expect(response.status).toBe(200);
    expect(response.headers['x-request-id']).not.toBe('private-client-id');
    await telemetry!.flush();
    const spans = memoryExport.spans.getFinishedSpans();
    expect(spans).toHaveLength(3);
    expect(new Set(spans.map((span) => span.spanContext().traceId)).size).toBe(1);
    expect(received).toHaveLength(2);
    for (const header of received) expect(header.split('-')[1]).toBe(spans[0]!.spanContext().traceId);
    const records = memoryExport.logs.getFinishedLogRecords();
    expect(records).toHaveLength(1);
    const record = JSON.parse(String(records[0]!.body));
    expect(record).toMatchObject({ route: '/api/posts/feed', status: 200, trace_sampled: true });
    const allData = JSON.stringify({ logs: records.map((r) => r.body), metrics: memoryExport.metrics.getMetrics(), spans: spans.map((s) => ({ attributes: s.attributes, name: s.name })) });
    for (const secret of ['private@example.com', 'private-client-id', 'private-value', token, 'private-api-key']) expect(allData).not.toContain(secret);
    expect(allData).toContain('http.server.request.duration');
  });
  it('records rejected and unmatched requests but excludes probes', async () => {
    const { logs, spans } = memory();
    const app = createApp(config(), { telemetry });
    expect((await request(app).get('/api/health')).status).toBe(200);
    expect((await request(app).get('/api/posts/feed')).status).toBe(401);
    expect((await request(app).get('/unknown/secret')).status).toBe(404);
    await telemetry!.flush();
    expect(spans.getFinishedSpans()).toHaveLength(2);
    expect(logs.getFinishedLogRecords().map((r) => JSON.parse(String(r.body)).status)).toEqual([401, 404]);
  });
  it('preserves proxy errors and marks failed spans', async () => {
    const { logs, spans } = memory();
    const app = createApp(config(), { telemetry, authenticate: async () => {} });
    expect((await request(app).get('/api/posts/feed')).status).toBe(502);
    await telemetry!.flush();
    expect(spans.getFinishedSpans().some((s) => s.status.code === 2)).toBe(true);
    expect(JSON.parse(String(logs.getFinishedLogRecords()[0]!.body)).level).toBe('error');
  });
  it('represents an upstream timeout as a 502 error span and log after the configured timeout', async () => {
    const { logs, spans } = memory();
    upstream = createServer(() => {});
    await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    const app = createApp({ ...config(url), upstreamTimeoutMs: 150 }, { telemetry, authenticate: async () => {} });
    const response = await request(app).get('/api/posts/feed');
    upstream.closeAllConnections();
    expect(response.status).toBe(502);
    expect(response.body).toEqual({ error: 'Upstream service unavailable' });
    await telemetry!.flush();
    expect(spans.getFinishedSpans().filter((s) => s.status.code === 2).map((s) => s.name).sort())
      .toEqual(['GET /api/posts/feed', 'Proxy upstream request']);
    const record = JSON.parse(String(logs.getFinishedLogRecords()[0]!.body));
    expect(record).toMatchObject({ level: 'error', status: 502, route: '/api/posts/feed' });
    expect(record.duration_ms).toBeGreaterThanOrEqual(150);
  });
  it('preserves Identity failures without exporting exception text', async () => {
    const { logs } = memory();
    await expect(telemetry!.identity(async () => { throw new Error('private-password'); })).rejects.toThrow('private-password');
    await telemetry!.identity(async () => ({ status: 503 }));
    await telemetry!.flush();
    expect(JSON.stringify(logs.getFinishedLogRecords())).not.toContain('private-password');
  });
  it('bounds queued request telemetry under a burst and records aborted requests once', async () => {
    const { logs, spans } = memory();
    for (let i = 0; i < 2000; i++) {
      const req = { method: 'GET', path: '/unknown' } as Request;
      const res = Object.assign(new EventEmitter(), { statusCode: 404, writableFinished: i !== 0, setHeader: () => {} });
      telemetry!.middleware(req, res as unknown as Response, () => {});
      res.emit('close'); res.emit('finish');
    }
    await telemetry!.flush();
    expect(logs.getFinishedLogRecords().length).toBeGreaterThan(0);
    expect(logs.getFinishedLogRecords().length).toBeLessThanOrEqual(576);
    expect(spans.getFinishedSpans().length).toBeLessThanOrEqual(576);
    expect(JSON.parse(String(logs.getFinishedLogRecords()[0]!.body)).status).toBe(499);
  });

  it('keeps requests independent from exporter failures', async () => {
    telemetry = createTelemetry(env);
    const app = createApp(config(), { telemetry });
    expect((await request(app).get('/api/posts/feed')).status).toBe(401);
    expect((await request(app).get('/unknown')).status).toBe(404);
  });
});
