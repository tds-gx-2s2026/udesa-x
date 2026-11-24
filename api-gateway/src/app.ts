import type { Telemetry } from './observability/telemetry.js';
import { AuthenticationError, createAuthenticator } from './auth.js';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response, type RequestHandler as ExpressRequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { type ClientRequest, type IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { createProxyMiddleware, type RequestHandler } from 'http-proxy-middleware';
import type { GatewayConfig } from './config.js';
import { isMediaRead, matchPublicRoute, type ServiceName } from './routes.js';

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
// The AI service has a 45-second deadline. Use a separate idle timeout for SSE.
const ASSISTANT_UPSTREAM_TIMEOUT_MS = 50_000;

type ServiceProxies = Record<Exclude<ServiceName, 'ai'>, ExpressRequestHandler> & { ai?: ExpressRequestHandler };

export interface AppDependencies {
  telemetry?: Telemetry;
  proxies?: ServiceProxies;
  hostname?: string;
  authenticate?: ReturnType<typeof createAuthenticator>;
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
  app.disable('x-powered-by');
  if (dependencies.telemetry) app.use(dependencies.telemetry.middleware);
  app.set('trust proxy', config.trustProxyHops || false);
  app.set('case sensitive routing', true);

  // One prefix boundary, matching #212: route matching and rewriting use
  // service paths after Express removes /api.
  const router = express.Router({ caseSensitive: true });
  const proxies = dependencies.proxies ?? createProxies(config, dependencies.telemetry);
  const authenticate = dependencies.authenticate ?? createAuthenticator(config, dependencies.telemetry);
  const assistantQuota = config.aiServiceUrl ? rateLimit({
    windowMs: 24 * 60 * 60 * 1000,
    limit: 20,
    keyGenerator: (_request, response) => String(response.locals.assistantSubject),
    identifier: 'explore-per-user',
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Alcanzaste el límite de 20 consultas diarias del asistente.' },
  }) : undefined;

  const resolveRoute = (method: string, path: string) => {
    const match = matchPublicRoute(method, path);
    if (!match || (match.service === 'ai' && !assistantQuota)) return null;
    const handler = proxies[match.service];
    return handler ? { match, handler } : null;
  };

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
    if (request.method !== 'OPTIONS') return next();
    const requestedMethod = request.header('Access-Control-Request-Method');
    if (request.path === '/health' && (!requestedMethod || requestedMethod === 'GET')) {
      return next();
    }
    if (!requestedMethod || !resolveRoute(requestedMethod, request.path)) {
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

  router.use(async (request: Request, response: Response, next: NextFunction) => {
    if (request.path.startsWith('/internal')) {
      return notFound(response);
    }

    const route = resolveRoute(request.method, request.path);
    if (!route) return notFound(response);
    const { match, handler } = route;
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

    for (const header of CLIENT_CONTROLLED_HEADERS) delete request.headers[header];
    if (upgrade) {
      // The query is dropped on purpose: nothing uses it, and a token there would end up in logs.
      request.url = match.upstreamPath;
      if (!('upgrade' in handler) || typeof handler.upgrade !== 'function') {
        return response.status(502).json({ error: 'WebSocket proxy unavailable' });
      }
      return handler.upgrade(request, upgrade.socket as Socket, upgrade.head);
    }
    response.setHeader('X-Served-By', dependencies.hostname ?? process.env.HOSTNAME ?? 'api-gateway');
    if (match.service === 'ai' && assistantQuota) {
      if (response.destroyed) return;
      response.setHeader('Cache-Control', 'no-store');
      if (!subject) return response.status(503).json({ error: 'Identity service unavailable' });
      response.locals.assistantSubject = subject.toLowerCase();
      // The assistant takes its arguments in JSON. Keep the upstream path canonical.
      request.url = match.upstreamPath;
      // Node already handles 100 Continue on ingress. The proxy skips its request hook if Expect is forwarded.
      delete request.headers.expect;
      return assistantQuota(request, response, (error?: unknown) => {
        if (error) return next(error);
        if (!response.destroyed) return handler(request, response, next);
      });
    }
    request.url = `${match.upstreamPath}${queryOf(request.originalUrl)}`;
    return handler(request, response, next);
  });

  app.use('/api', router);
  app.use((_request: Request, response: Response) => notFound(response));

  return app;
}

function createProxies(config: GatewayConfig, telemetry?: Telemetry): ServiceProxies {
  return {
    identity: proxy(config.identityUrl, config.upstreamTimeoutMs, telemetry),
    post: proxy(config.postUrl, config.upstreamTimeoutMs, telemetry),
    social: proxy(config.socialUrl, config.upstreamTimeoutMs, telemetry),
    notification: proxy(config.notificationUrl, config.upstreamTimeoutMs, telemetry),
    messaging: proxy(config.messagingUrl, config.upstreamTimeoutMs, telemetry),
    ai: config.aiServiceUrl ? proxy(config.aiServiceUrl, ASSISTANT_UPSTREAM_TIMEOUT_MS, telemetry, true) : undefined,
  };
}

function proxy(target: string, timeout: number, telemetry?: Telemetry, streaming = false): RequestHandler<Request, Response> {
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
      proxyReq: (proxyRequest, request, response) => {
        telemetry?.proxyStart(request, (name, value) => proxyRequest.setHeader(name, value));
        if (streaming) cancelUpstreamOnDisconnect(proxyRequest, response);
      },
      proxyRes: (proxyResponse, request, response) => {
        telemetry?.proxyEnd(request, proxyResponse.statusCode ?? 502);
        if (streaming) {
          proxyResponse.headers['cache-control'] = 'no-store';
          if (/^text\/event-stream(?:\s*;|$)/i.test(String(proxyResponse.headers['content-type']))) {
            proxyResponse.headers['x-accel-buffering'] = 'no';
          }
          const closeIncomplete = () => {
            if (!proxyResponse.complete && !response.destroyed) response.destroy();
          };
          proxyResponse.once('error', closeIncomplete);
          proxyResponse.once('close', closeIncomplete);
        }
      },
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

function cancelUpstreamOnDisconnect(request: ClientRequest, response: ServerResponse): void {
  if (response.destroyed) {
    request.destroy();
    return;
  }
  response.once('close', () => {
    // The incoming POST may already be fully read when the user cancels the SSE stream.
    if (!response.writableFinished) request.destroy();
  });
}

function queryOf(originalUrl: string): string {
  const index = originalUrl.indexOf('?');
  return index === -1 ? '' : originalUrl.slice(index);
}

function notFound(response: Response): Response {
  return response.status(404).json({ error: 'Route not exposed by API Gateway' });
}
