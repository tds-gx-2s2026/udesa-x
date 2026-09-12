export interface GatewayConfig {
  port: number;
  identityUrl: string;
  postUrl: string;
  socialUrl: string;
  corsOrigins: string[];
  rateLimitWindowMs: number;
  rateLimitMax: number;
  upstreamTimeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  return {
    port: integer(env.PORT, 8088),
    identityUrl: url(env.IDENTITY_SERVICE_URL, 'http://identity-service:8080'),
    postUrl: url(env.POST_SERVICE_URL, 'http://post-service:3000'),
    socialUrl: url(env.SOCIAL_SERVICE_URL, 'http://social-service:8000'),
    corsOrigins: csv(env.CORS_ORIGINS),
    rateLimitWindowMs: integer(env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    rateLimitMax: integer(env.RATE_LIMIT_MAX, 100),
    upstreamTimeoutMs: integer(env.UPSTREAM_TIMEOUT_MS, 5_000),
  };
}

function integer(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Expected a positive integer, received: ${value}`);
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
