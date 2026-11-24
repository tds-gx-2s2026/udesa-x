export interface GatewayConfig {
  jwtSecret: string;
  internalApiKey: string;
  identityStateTimeoutMs: number;
  port: number;
  trustProxyHops: number;
  identityUrl: string;
  postUrl: string;
  socialUrl: string;
  notificationUrl: string;
  messagingUrl: string;
  aiServiceUrl?: string;
  corsOrigins: string[];
  rateLimitWindowMs: number;
  rateLimitMax: number;
  mediaRateLimitMax: number;
  upstreamTimeoutMs: number;
  requestTimeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const aiServiceUrl = assistantOrigin(env);
  return {
    port: integer(env.PORT, 8088),
    trustProxyHops: nonNegativeInteger(env.TRUST_PROXY_HOPS),
    identityUrl: url(env.IDENTITY_SERVICE_URL, 'http://identity-service:8080'),
    postUrl: url(env.POST_SERVICE_URL, 'http://post-service:3000'),
    socialUrl: url(env.SOCIAL_SERVICE_URL, 'http://social-service:8000'),
    notificationUrl: url(env.NOTIFICATION_SERVICE_URL, 'http://notification-service:8000'),
    messagingUrl: url(env.MESSAGING_SERVICE_URL, 'http://messaging-service:8000'),
    ...(aiServiceUrl ? { aiServiceUrl } : {}),
    corsOrigins: csv(env.CORS_ORIGINS),
    rateLimitWindowMs: integer(env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    rateLimitMax: integer(env.RATE_LIMIT_MAX, 300),
    mediaRateLimitMax: integer(env.MEDIA_RATE_LIMIT_MAX, 1000),
    upstreamTimeoutMs: integer(env.UPSTREAM_TIMEOUT_MS, 30_000),
    // Node corta a los 5 min todo request que no terminó de llegar; un video de 512 MiB
    // desde un celular puede tardar más (#34).
    requestTimeoutMs: integer(env.HTTP_REQUEST_TIMEOUT_MS, 15 * 60 * 1000, 'HTTP_REQUEST_TIMEOUT_MS'),
    jwtSecret: secret(env.JWT_SECRET, "JWT_SECRET", 32),
    internalApiKey: secret(env.INTERNAL_API_KEY, "INTERNAL_API_KEY", 1),
    identityStateTimeoutMs: integer(env.IDENTITY_STATE_TIMEOUT_MS, 2000),
  };
}

function assistantOrigin(env: NodeJS.ProcessEnv): string | undefined {
  const enabled = env.AI_ASSISTANT_ENABLED ?? 'false';
  if (enabled === 'false') return;
  if (enabled !== 'true') throw new Error('AI_ASSISTANT_ENABLED must be true or false');

  const value = env.AI_SERVICE_URL ?? '';
  const origin = URL.canParse(value) ? new URL(value) : undefined;
  if (!origin || !['http:', 'https:'].includes(origin.protocol) || origin.pathname !== '/' ||
      origin.username || origin.password || origin.search || origin.hash) {
    throw new Error('AI_SERVICE_URL must be an HTTP(S) origin when the assistant is enabled');
  }
  return origin.origin;
}

function integer(value: string | undefined, fallback: number, name?: string): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name ? `${name}: ` : ''}Expected a positive integer, received: ${value}`);
  }
  return parsed;
}

function url(value: string | undefined, fallback: string): string {
  const candidate = value ?? fallback;
  const parsed = new URL(candidate);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`Expected an HTTP(S) service URL, received: ${candidate}`);
  }
  return parsed.toString().replace(/\/$/, '');
}

function csv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function nonNegativeInteger(value: string | undefined): number {
  if (value === undefined) return 0;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`Expected a non-negative integer, received: ${value}`);
  }
  return Number(value);
}

function secret(value: string | undefined, name: string, bytes: number): string {
  if (!value?.trim() || Buffer.byteLength(value, 'utf8') < bytes) {
    throw new Error(`${name} must be configured with at least ${bytes} UTF-8 bytes`);
  }
  return value;
}
