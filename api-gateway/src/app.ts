import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createProxyMiddleware, type RequestHandler } from 'http-proxy-middleware';
import type { GatewayConfig } from './config.js';
import { matchPublicRoute, type ServiceName } from './routes.js';

const CLIENT_CONTROLLED_HEADERS = [
  'x-internal-api-key',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-port',
  'x-forwarded-proto',
  'x-forwarded-server',
  'x-served-by',
] as const;

export interface AppDependencies {
  proxies?: Record<ServiceName, RequestHandler>;
  hostname?: string;
}

export function createApp(config: GatewayConfig, dependencies: AppDependencies = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops || false);

  // El Ingress de la catedra rutea /api hacia el Gateway y el ALB no reescribe el
  // path, asi que el contrato publico entero vive bajo /api. Dentro del router los
  // paths llegan ya sin el prefijo, que es la forma en la que PUBLIC_ROUTES los
  // describe y en la que viajan hacia los upstreams.
  const router = express.Router();

  router.use(
    rateLimit({
      windowMs: config.rateLimitWindowMs,
      limit: config.rateLimitMax,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: (request) => request.path === '/health' && ['GET', 'HEAD', 'OPTIONS'].includes(request.method),
    }),
  );

  router.use((request: Request, response: Response, next: NextFunction) => {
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

  const proxies = dependencies.proxies ?? createProxies(config);
  router.use((request: Request, response: Response, next: NextFunction) => {
    if (request.path.startsWith('/internal')) {
      return notFound(response);
    }

    const match = matchPublicRoute(request.method, request.path);
    if (!match) return notFound(response);

    for (const header of CLIENT_CONTROLLED_HEADERS) delete request.headers[header];
    request.url = `${match.upstreamPath}${queryOf(request.originalUrl)}`;
    response.setHeader('X-Served-By', dependencies.hostname ?? process.env.HOSTNAME ?? 'api-gateway');
    return proxies[match.service](request, response, next);
  });

  app.use('/api', router);

  // Cualquier cosa fuera de /api responde el mismo 404 del allowlist, para no
  // filtrar el 404 HTML por defecto de Express.
  app.use((_request: Request, response: Response) => notFound(response));

  return app;
}

function createProxies(config: GatewayConfig): Record<ServiceName, RequestHandler> {
  return {
    identity: proxy(config.identityUrl, config.upstreamTimeoutMs),
    post: proxy(config.postUrl, config.upstreamTimeoutMs),
    social: proxy(config.socialUrl, config.upstreamTimeoutMs),
  };
}

function proxy(target: string, timeout: number): RequestHandler {
  return createProxyMiddleware({
    target,
    changeOrigin: true,
    xfwd: true,
    timeout,
    proxyTimeout: timeout,
    on: {
      error: (_error, _request, response) => {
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
