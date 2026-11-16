import { NodeSDK } from '@opentelemetry/sdk-node';
import type { DestinationStream } from 'pino';
import { createAppLogger } from './logger.js';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { context, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace, metrics as metricsApi, type Span } from '@opentelemetry/api';
import { SeverityNumber, logs as logsApi } from '@opentelemetry/api-logs';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler, type SpanExporter } from '@opentelemetry/sdk-trace-node';
import { PeriodicExportingMetricReader, type PushMetricExporter } from '@opentelemetry/sdk-metrics';
import { BatchLogRecordProcessor, type LogRecordExporter } from '@opentelemetry/sdk-logs';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
import type { Request, RequestHandler } from 'express';
import { matchPublicRoute, PUBLIC_ROUTES } from '../routes.js';

export function routeTemplate(method: string, path: string): string {
  if (path === '/api/health' && ['GET', 'HEAD', 'OPTIONS'].includes(method)) return '/api/health';
  if (!path.startsWith('/api/')) return 'unmatched';
  const match = matchPublicRoute(method === 'OPTIONS' ? 'GET' : method, path.slice(4));
  return PUBLIC_ROUTES.find((route) => route.description === match?.description)?.telemetryPath ?? 'unmatched';
}

export function telemetryConfig(env: NodeJS.ProcessEnv) {
  if (env.OTEL_ENABLED !== 'true') return undefined;
  let endpoint: URL;
  try { endpoint = new URL(env.OTEL_EXPORTER_OTLP_ENDPOINT ?? ''); }
  catch { throw new Error('Invalid OTLP endpoint'); }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('OTLP requires an HTTPS endpoint without credentials or query');
  }
  const authorization = env.OTEL_EXPORTER_OTLP_AUTHORIZATION;
  if (!authorization || !/^Basic [A-Za-z0-9+/]+=*$/.test(authorization)) throw new Error('OTLP Basic authorization is required');
  const ratio = Number(env.OTEL_TRACES_SAMPLER_ARG ?? '1');
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) throw new Error('Invalid trace sampling ratio');
  return { endpoint: endpoint.href.replace(/\/$/, ''), authorization, ratio,
    environment: env.OTEL_DEPLOYMENT_ENVIRONMENT ?? 'production', version: env.APP_VERSION ?? 'unknown' };
}

interface Exporters { spans: SpanExporter; metrics: PushMetricExporter; logs: LogRecordExporter; stdout?: DestinationStream }

export function createTelemetry(env: NodeJS.ProcessEnv = process.env, exporters?: Exporters) {
  const config = telemetryConfig(env);
  if (!config) return undefined;
  const resource = resourceFromAttributes({ 'service.name': 'api-gateway', 'service.version': config.version,
    'deployment.environment.name': config.environment });
  const options = (signal: string) => ({ url: `${config.endpoint}/v1/${signal}`,
    headers: { Authorization: config.authorization }, timeoutMillis: 3000, concurrencyLimit: 1 });
  const queue = { maxQueueSize: 512, maxExportBatchSize: 64, scheduledDelayMillis: 1000, exportTimeoutMillis: 3000 };
  const spanProcessor = new BatchSpanProcessor(exporters?.spans ?? new OTLPTraceExporter(options('traces')), queue);
  const metricReader = new PeriodicExportingMetricReader({ exporter: exporters?.metrics ?? new OTLPMetricExporter(options('metrics')),
    exportIntervalMillis: 60_000, exportTimeoutMillis: 3000 });
  const logProcessor = new BatchLogRecordProcessor({ exporter: exporters?.logs ?? new OTLPLogExporter(options('logs')), ...queue });
  const sdk = new NodeSDK({ resource, resourceDetectors: [],
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(config.ratio) }),
    spanProcessors: [spanProcessor], metricReaders: [metricReader], logRecordProcessors: [logProcessor],
  });
  sdk.start();
  const tracer = trace.getTracer('udesa-x.gateway');
  const meter = metricsApi.getMeter('udesa-x.gateway');
  const logger = logsApi.getLogger('udesa-x.gateway');
  const appLogger = createAppLogger(exporters?.stdout);
  const duration = meter.createHistogram('http.server.request.duration', { unit: 's', advice: { explicitBucketBoundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] } });
  const requests = meter.createCounter('http.server.requests');
  const propagator = new W3CTraceContextPropagator();
  const ids = new WeakMap<Request, string>();
  const incoming = new WeakMap<Request, Span>();
  const outgoing = new WeakMap<Request, Span>();
  const finishers = new WeakMap<Request, (status?: number) => void>();
  const inject = (span: Span) => {
    const carrier: Record<string, string> = {};
    propagator.inject(trace.setSpan(ROOT_CONTEXT, span), carrier, { set: (target, key, value) => { target[key] = value; } });
    return carrier;
  };
  const middleware: RequestHandler = (request, response, next) => {
    const route = routeTemplate(request.method, request.path);
    // Probes are deliberately omitted. Unknown paths share a single series.
    if (route === '/api/health') return next();
    const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(request.method) ? request.method : '_OTHER';
    const requestId = randomUUID();
    ids.set(request, requestId);
    response.setHeader('X-Request-Id', requestId);
    const started = performance.now();
    // Public client-supplied trace/request IDs are not trusted or exported.
    tracer.startActiveSpan(`${method} ${route}`, { kind: SpanKind.SERVER,
      attributes: { 'http.request.method': method, 'http.route': route } }, ROOT_CONTEXT, (span) => {
      incoming.set(request, span);
      let finished = false;
      // A WebSocket handshake never finishes its synthetic response: `handshakeEnd` passes
      // the status the upstream answered (101 when the tunnel opens).
      const finish = (handshakeStatus?: number) => {
        if (finished) return;
        finished = true;
        finishers.delete(request);
        const status = handshakeStatus ?? (response.writableFinished ? response.statusCode : 499);
        const elapsed = (performance.now() - started) / 1000;
        const attributes = { 'http.request.method': method, 'http.route': route, 'http.response.status_code': status };
        requests.add(1, attributes);
        duration.record(elapsed, attributes);
        span.setAttribute('http.response.status_code', status);
        if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
        const sc = span.spanContext();
        const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        const record = { timestamp: new Date().toISOString(), level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
          service: 'api-gateway', route, method, status, duration_ms: Math.round(elapsed * 1000), msg: 'HTTP request completed',
          request_id: requestId, trace_id: sc.traceId, span_id: sc.spanId, trace_sampled: Boolean(sc.traceFlags & 1) };
        appLogger[level]({ route, method, status, duration_ms: record.duration_ms,
          request_id: requestId, trace_id: sc.traceId, span_id: sc.spanId, trace_sampled: record.trace_sampled }, record.msg);
        logger.emit({ context: trace.setSpan(ROOT_CONTEXT, span), body: JSON.stringify(record), attributes: record,
          severityNumber: status >= 500 ? SeverityNumber.ERROR : status >= 400 ? SeverityNumber.WARN : SeverityNumber.INFO });
        const pending = outgoing.get(request);
        if (pending) { pending.end(); outgoing.delete(request); }
        incoming.delete(request);
        span.end();
      };
      finishers.set(request, finish);
      response.once('finish', () => finish());
      response.once('close', () => finish());
      next();
    });
  };
  const proxyEnd = (request: Request, status: number) => {
    const span = outgoing.get(request);
    if (!span) return;
    span.setAttribute('http.response.status_code', status);
    if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
    span.end(); outgoing.delete(request);
  };
  return {
    middleware,
    async identity<T extends { status: number }>(call: (headers: Record<string, string>) => Promise<T>): Promise<T> {
      return tracer.startActiveSpan('POST /internal/auth/session-state', { kind: SpanKind.CLIENT }, async (span) => {
        try {
          const result = await call(inject(span));
          span.setAttribute('http.response.status_code', result.status);
          if (result.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
          return result;
        } catch (error) { span.setStatus({ code: SpanStatusCode.ERROR }); throw error; }
        finally { span.end(); }
      });
    },
    proxyStart(request: Request, setHeader: (name: string, value: string) => void) {
      const parent = incoming.get(request);
      if (!parent) return;
      const span = tracer.startSpan('Proxy upstream request', { kind: SpanKind.CLIENT }, trace.setSpan(ROOT_CONTEXT, parent));
      outgoing.set(request, span);
      for (const [key, value] of Object.entries(inject(span))) setHeader(key, value);
      const requestId = ids.get(request);
      if (requestId) setHeader('x-request-id', requestId);
    },
    proxyEnd,
    // Closes the request log, metric and span when the upstream answers a WebSocket handshake.
    // The tunnel can stay open for hours, so the request ends with the handshake, not the socket.
    handshakeEnd(request: Request, status: number) {
      proxyEnd(request, status);
      finishers.get(request)?.(status);
    },
    async flush() { await Promise.allSettled([spanProcessor.forceFlush(), metricReader.forceFlush(), logProcessor.forceFlush()]); },
    async shutdown() {
      await Promise.allSettled([sdk.shutdown()]);
      appLogger.flush();
      trace.disable(); context.disable(); metricsApi.disable(); logsApi.disable();
    },
  };
}
export type Telemetry = NonNullable<ReturnType<typeof createTelemetry>>;
