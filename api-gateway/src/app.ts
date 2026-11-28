import { createAssistantQuota, type AssistantQuota } from './assistant-quota.js';
import { assistantProxy } from './assistant-proxy.js';
import { notesDraftProxy } from './notes-draft-proxy.js';
import type { Telemetry } from './observability/telemetry.js';
import { AuthenticationError, createAuthenticator } from './auth.js';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response, type RequestHandler as ExpressRequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { type IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { createProxyMiddleware, type RequestHandler } from 'http-proxy-middleware';
import type { GatewayConfig } from './config.js';
import { isMediaRead, isNoteDraft, isNotePublish, matchPublicRoute, NOTES_DRAFT_PATH, type ServiceName } from './routes.js';

const CLIENT_CONTROLLED_HEADERS = [
  'traceparent', 'tracestate', 'baggage', 'x-request-id',
  // CORS terminates at the gateway; upstream calls are server-to-server.
  'origin',
  'x-internal-api-key',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-port',
  'x-forwarded-proto',
  'x-forwarded-server',
  'x-served-by',
  'x-user-id',
  'x-role',
  'x-session-id',
] as const;

// Same JSON `{ error }` body as the gateway's 404/401/502; the limiter still
// sets the RateLimit and Retry-After headers before sending it.
const RATE_LIMITED = { error: 'Too many requests, please try again later' };
const CLIENT_TIMEOUT_MARGIN_MS = 1000;
// #285: Post-service keeps its own limits (5 notes/day with code note_limit_exceeded); this 429 has no `code`.
export const NOTE_PUBLISH_LIMIT = 10;
export const NOTE_PUBLISH_WINDOW_MS = 60 * 60 * 1000;

export interface AppDependencies {
  telemetry?: Telemetry;
  proxies?: Record<ServiceName, ExpressRequestHandler>;
  hostname?: string;
  authenticate?: (authorization: string | undefined, route: Parameters<ReturnType<typeof createAuthenticator>>[1]) => Promise<string | void>;
  assistantQuota?: AssistantQuota;
  notesDraft?: ExpressRequestHandler;
}

const pendingUpgrades = new WeakMap<IncomingMessage, { socket: Duplex; head: Buffer }>();

/**
 * Node emits `upgrade` outside Express, so a proxy subscribed to it skips every middleware.
 * Sending the handshake through the app instead applies the same rate limit, allowlist,
 * authentication and header stripping as any other request. A rejection is written to the
 * socket as a normal HTTP response; `next` never runs the HTTP proxy for a handshake.
 */
export function createUpgradeHandler(app: Express) {
  return (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', () => socket.destroy());
    if (request.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const response = new ServerResponse(request);
    response.assignSocket(socket as Socket);
    response.shouldKeepAlive = false;
    response.on('finish', () => socket.end());
    pendingUpgrades.set(request, { socket, head });
    app(request, response);
  };
}

export function createApp(config: GatewayConfig, dependencies: AppDependencies = {}) {
  const app = express();
  const quota = config.assistant ? dependencies.assistantQuota ?? createAssistantQuota(config.assistant.redisUrl) : undefined;
  const stopping = new AbortController();
  app.once('gateway:shutdown', () => { stopping.abort(); quota?.close(); });
  app.disable('x-powered-by');
  if (dependencies.telemetry) app.use(dependencies.telemetry.middleware);
  app.set('trust proxy', config.trustProxyHops || false);
  app.set('case sensitive routing', true);

  // One prefix boundary, matching #212: route matching and rewriting use
  // service paths after Express removes /api.
  const router = express.Router({ caseSensitive: true });

  // Media reads get a separate, larger quota: one feed page loads many images,
  // which would otherwise exhaust the API quota shared by the same client IP.
  const mediaRead = (request: Request) => isMediaRead(request.method, request.path);
  router.use(
    rateLimit({
      windowMs: config.rateLimitWindowMs,
      limit: config.rateLimitMax,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: RATE_LIMITED,
      skip: (request) =>
        mediaRead(request) || (request.path === '/health' && ['GET', 'HEAD', 'OPTIONS'].includes(request.method)),
    }),
  );
  router.use(
    rateLimit({
      windowMs: config.rateLimitWindowMs,
      limit: config.mediaRateLimitMax,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: RATE_LIMITED,
      skip: (request) => !mediaRead(request),
    }),
  );

  router.use((request: Request, response: Response, next: NextFunction) => {
    if (/^\/(?:ai\/assistant(?:\/feedback)?|posts\/semantic-search)\/?$/.test(request.path) && !config.assistant) return notFound(response);
    if ((isNoteDraft(request.path) || isNotePublish(request.path)) && !config.assistant?.notes) return notFound(response);
    if (request.method !== 'OPTIONS') return next();
    const requestedMethod = request.header('Access-Control-Request-Method');
    if (request.path === '/health' && (!requestedMethod || requestedMethod === 'GET')) {
      return next();
    }
    if (!requestedMethod || !matchPublicRoute(requestedMethod, request.path)) {
      return notFound(response);
    }
    return next();
  });
  router.use(
    cors({
      origin: config.corsOrigins.length === 0 ? false : config.corsOrigins,
      allowedHeaders: ['Authorization', 'Content-Type', 'Accept'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  router.options('/health', (_request, response) => {
    response.sendStatus(204);
  });

  router.get('/health', (_request, response) => {
    response.status(200).json({ status: 'ok', service: 'api-gateway' });
  });

  const proxies = dependencies.proxies ?? createProxies(config, dependencies.telemetry, stopping.signal);
  const notesDraft = dependencies.notesDraft ?? notesDraftProxy(config.assistant?.aiUrl ?? 'http://ai-service:3000', fetch, stopping.signal, dependencies.telemetry);
  // Keyed by the verified subject, set after authentication; in memory (replicas: 1).
  const notePublishLimit = rateLimit({
    windowMs: NOTE_PUBLISH_WINDOW_MS,
    limit: NOTE_PUBLISH_LIMIT,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: RATE_LIMITED,
    keyGenerator: (_request, response) => `note-publish:${response.locals.noteSubject}`,
  });
  const authenticate = dependencies.authenticate ?? createAuthenticator(config, dependencies.telemetry);
  router.use(async (request: Request, response: Response, next: NextFunction) => {
    if (request.path.startsWith('/internal')) {
      return notFound(response);
    }

    const match = matchPublicRoute(request.method, request.path);
    if (!match) return notFound(response);
    const upgrade = pendingUpgrades.get(request);
    if (match.websocket && !upgrade) {
      response.setHeader('Upgrade', 'websocket');
      return response.status(426).json({ error: 'This route requires a WebSocket connection' });
    }
    if (!match.websocket && upgrade) return notFound(response);
    let subject: string | void;
    try { subject = await authenticate(request.header('Authorization'), match); }
    catch (error) {
      const status = error instanceof AuthenticationError ? error.status : 503;
      response.setHeader('Cache-Control', 'no-store');
      return response.status(status).json({ error: status === 401 ? 'Invalid or expired access token' : status === 403 ? 'Forbidden' : 'Identity service unavailable' });
    }

    if (match.service === 'post' && match.upstreamPath === '/posts/semantic-search') {
      const q = request.query.q;
      const validInteger = (value: unknown, max: number) => value === undefined || (typeof value === 'string' && /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= max);
      if (Object.keys(request.query).some((key) => !['q', 'days', 'limit'].includes(key)) || typeof q !== 'string' || q.trim().length < 2 || q.length > 200 || !validInteger(request.query.days, 30) || !validInteger(request.query.limit, 20)) {
        return response.status(400).json({ error: 'Invalid semantic search query' });
      }
      if (!await admitAssistant(subject, quota, response) || response.destroyed) return;
    }
    if (match.service === 'ai' && match.upstreamPath === NOTES_DRAFT_PATH) {
      // #285: el borrador no cobra la cuota del asistente; solo acepta {verificacion_id}.
      response.setHeader('Cache-Control', 'no-store');
      return express.json({ limit: '1kb', strict: true })(request, response, (error?: unknown) => {
        const invalid = (status = 400) => { response.status(status).json({ error: 'invalid_request' }); };
        if (error) return invalid(typeof error === 'object' && 'status' in error && error.status === 413 ? 413 : 400);
        const value: unknown = request.body;
        if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
        const input = value as Record<string, unknown>;
        if (Object.keys(input).length !== 1 || typeof input.verificacion_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.verificacion_id)) return invalid();
        for (const header of CLIENT_CONTROLLED_HEADERS) delete request.headers[header];
        response.setHeader('X-Served-By', dependencies.hostname ?? process.env.HOSTNAME ?? 'api-gateway');
        if (stopping.signal.aborted) { response.status(503).json({ error: 'post_unavailable' }); return; }
        if (response.destroyed) return;
        void Promise.resolve(notesDraft(request, response, next)).catch(next);
      });
    }
    if (match.service === 'ai') {
      response.setHeader('Cache-Control', 'no-store');
      const isFeedback = match.upstreamPath === '/ai/assistant/feedback';
      const invalidError = isFeedback ? 'Invalid assistant feedback' : 'Invalid assistant request';
      return express.json({ limit: isFeedback ? 1024 : '16kb', strict: true })(request, response, (error?: unknown) => {
        if (error) {
          const oversized = !isFeedback && typeof error === 'object' && 'status' in error && error.status === 413;
          response.status(oversized ? 413 : 400).json({ error: invalidError }); return;
        }
        void (async () => {
          if (response.destroyed) return;
          if (stopping.signal.aborted) { response.status(503).json({ error: 'Assistant unavailable' }); return; }
          const value: unknown = request.body;
          if (!value || typeof value !== 'object' || Array.isArray(value)) { response.status(400).json({ error: invalidError }); return; }
          const input = value as Record<string, unknown>;
          if (isFeedback) {
            if (!isValidAssistantFeedback(input)) { response.status(400).json({ error: invalidError }); return; }
          } else {
            if (!isValidAssistantRequest(input)) { response.status(400).json({ error: invalidError }); return; }
            // #285: sin Verificar habilitado se rechaza antes de cobrar: ai-service no podría responderla.
            if (input.modo === 'verificar' && !config.assistant?.verify) { response.status(404).json({ error: 'Assistant verification not enabled' }); return; }
            // Una verificación sale a la web, así que además consume el subcupo de 10/día.
            if (!await admitAssistant(subject, quota, response, input.modo === 'verificar')) return;
          }
          if (response.destroyed) return;
          for (const header of CLIENT_CONTROLLED_HEADERS) delete request.headers[header];
          request.url = match.upstreamPath;
          response.setHeader('X-Served-By', dependencies.hostname ?? process.env.HOSTNAME ?? 'api-gateway');
          proxies.ai(request, response, next);
        })().catch(next);
      });
    }
    const forward = () => {
      for (const header of CLIENT_CONTROLLED_HEADERS) delete request.headers[header];
      if (upgrade) {
        // The query is dropped on purpose: nothing uses it, and a token there would end up in logs.
        request.url = match.upstreamPath;
        const handler = proxies[match.service];
        if (!('upgrade' in handler) || typeof handler.upgrade !== 'function') {
          return response.status(502).json({ error: 'WebSocket proxy unavailable' });
        }
        return handler.upgrade(request, upgrade.socket as Socket, upgrade.head);
      }
      request.url = `${match.upstreamPath}${queryOf(request.originalUrl)}`;
      response.setHeader('X-Served-By', dependencies.hostname ?? process.env.HOSTNAME ?? 'api-gateway');
      return proxies[match.service](request, response, next);
    };
    if (isNotePublish(match.upstreamPath)) {
      if (typeof subject !== 'string') return response.status(503).json({ error: 'Identity service unavailable' });
      response.locals.noteSubject = subject;
      return notePublishLimit(request, response, (error?: unknown) => (error ? next(error) : forward()));
    }
    return forward();
  });

  app.use('/api', router);
  app.use((_request: Request, response: Response) => notFound(response));

  return app;
}

function createProxies(config: GatewayConfig, telemetry?: Telemetry, stopping?: AbortSignal): Record<ServiceName, ExpressRequestHandler> {
  return {
    ai: assistantProxy(config.assistant?.aiUrl ?? 'http://ai-service:3000', fetch, stopping, telemetry, config.upstreamTimeoutMs),
    identity: proxy(config.identityUrl, config.upstreamTimeoutMs, telemetry),
    post: proxy(config.postUrl, config.upstreamTimeoutMs, telemetry),
    social: proxy(config.socialUrl, config.upstreamTimeoutMs, telemetry),
    notification: proxy(config.notificationUrl, config.upstreamTimeoutMs, telemetry),
    messaging: proxy(config.messagingUrl, config.upstreamTimeoutMs, telemetry),
  };
}

function proxy(target: string, timeout: number, telemetry?: Telemetry): RequestHandler<Request, Response> {
  return createProxyMiddleware<Request, Response>({
    target,
    changeOrigin: true,
    xfwd: true,
    // The client socket must outlive the upstream one. With equal values the client
    // timer expires first and http-proxy drops the connection without the 502; it
    // still has to exist to free clients left open by an upstream that aborts mid-body.
    timeout: timeout + CLIENT_TIMEOUT_MARGIN_MS,
    proxyTimeout: timeout,
    on: {
      proxyReq: (proxyRequest, request) => telemetry?.proxyStart(request, (name, value) => proxyRequest.setHeader(name, value)),
      proxyRes: (proxyResponse, request) => telemetry?.proxyEnd(request, proxyResponse.statusCode ?? 502),
      // A handshake goes through `proxyReqWs` instead of `proxyReq`, and http-proxy answers the
      // client itself without emitting `proxyRes`: the upstream's answer is read here.
      proxyReqWs: (proxyRequest, request) => {
        telemetry?.proxyStart(request, (name, value) => proxyRequest.setHeader(name, value));
        proxyRequest.once('upgrade', () => telemetry?.handshakeEnd(request, 101));
        proxyRequest.once('response', (proxyResponse) => telemetry?.handshakeEnd(request, proxyResponse.statusCode ?? 502));
      },
      error: (_error, request, response) => {
        // For a handshake `response` is the client socket. After the tunnel opens this is a no-op.
        if (!('headersSent' in response)) telemetry?.handshakeEnd(request, 502);
        else telemetry?.proxyEnd(request, 502);
        if (response.writableEnded) return;
        if (!('headersSent' in response) || response.headersSent) {
          response.destroy();
          return;
        }
        response.writeHead(502, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: 'Upstream service unavailable' }));
      },
    },
  });
}

function queryOf(originalUrl: string): string {
  const index = originalUrl.indexOf('?');
  return index === -1 ? '' : originalUrl.slice(index);
}

function notFound(response: Response): Response {
  return response.status(404).json({ error: 'Route not exposed by API Gateway' });
}

const CONSULTA_ID_PATTERN = /^[a-f0-9]{32}\.(explorar|verificar)\.[A-Za-z0-9_-]{32}$/;

function isValidAssistantRequest(input: Record<string, unknown>): boolean {
  return !(
    Object.keys(input).some((key) => !['pregunta', 'post_id', 'modo'].includes(key)) ||
    typeof input.pregunta !== 'string' ||
    input.pregunta.trim().length < 2 ||
    input.pregunta.length > 2000 ||
    (input.post_id !== undefined && (typeof input.post_id !== 'string' || !/^[a-f0-9]{24}$/i.test(input.post_id))) ||
    (input.modo !== undefined && input.modo !== 'explorar' && input.modo !== 'verificar')
  );
}

function isValidAssistantFeedback(input: Record<string, unknown>): boolean {
  const keys = Object.keys(input);
  return (
    keys.length === 2 &&
    keys.includes('consulta_id') &&
    keys.includes('valor') &&
    typeof input.consulta_id === 'string' &&
    CONSULTA_ID_PATTERN.test(input.consulta_id) &&
    (input.valor === 'positivo' || input.valor === 'negativo')
  );
}

async function admitAssistant(subject: string | void, quota: AssistantQuota | undefined, response: Response, verification = false): Promise<boolean> {
  response.setHeader('Cache-Control', 'no-store');
  if (typeof subject !== 'string' || !quota) { response.status(503).json({ error: 'Assistant quota unavailable' }); return false; }
  let admission;
  try { admission = verification ? await quota.consume(subject, true) : await quota.consume(subject); }
  catch { if (!response.destroyed) response.status(503).json({ error: 'Assistant quota unavailable' }); return false; }
  if (response.destroyed) return false;
  if (!admission.allowed) {
    response.setHeader('Retry-After', admission.retryAfter);
    response.status(429).json({ error: verification
      ? 'Daily assistant limit reached (20 queries and 10 verifications per user)'
      : 'Daily assistant limit reached (20 queries per user)' });
    return false;
  }
  return true;
}
