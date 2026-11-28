export interface GatewayConfig {
  /** `verify`: modo Verificar (#285). Apagado, `modo: "verificar"` responde 404 sin cobrar cuota.
   *  `notes`: notas de contexto (#285). Apagado, sus dos rutas responden 404. */
  assistant?: { aiUrl: string; redisUrl: string; verify: boolean; notes: boolean };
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
  corsOrigins: string[];
  rateLimitWindowMs: number;
  rateLimitMax: number;
  mediaRateLimitMax: number;
  upstreamTimeoutMs: number;
  requestTimeoutMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const flag = env.ASSISTANT_ENABLED ?? 'false';
  if (!['true', 'false'].includes(flag)) throw new Error('ASSISTANT_ENABLED must be true or false');
  const verifyFlag = env.ASSISTANT_VERIFY_ENABLED ?? 'false';
  if (!['true', 'false'].includes(verifyFlag)) throw new Error('ASSISTANT_VERIFY_ENABLED must be true or false');
  if (verifyFlag === 'true' && flag !== 'true') throw new Error('ASSISTANT_VERIFY_ENABLED requires ASSISTANT_ENABLED=true');
  const notesFlag = env.ASSISTANT_NOTES_ENABLED ?? 'false';
  if (!['true', 'false'].includes(notesFlag)) throw new Error('ASSISTANT_NOTES_ENABLED must be true or false');
  if (notesFlag === 'true' && verifyFlag !== 'true') throw new Error('ASSISTANT_NOTES_ENABLED requires ASSISTANT_VERIFY_ENABLED=true');
  let assistant: GatewayConfig['assistant'];
  if (flag === 'true') {
    try {
      const parsed = new URL(env.ASSISTANT_REDIS_URL ?? '');
      if (!['redis:', 'rediss:'].includes(parsed.protocol) || !parsed.hostname) throw new Error();
    } catch { throw new Error('ASSISTANT_REDIS_URL must be a Redis URL'); }
    const aiUrl = new URL(url(env.AI_SERVICE_URL, 'http://ai-service:3000'));
    if (aiUrl.username || aiUrl.password || aiUrl.search || aiUrl.hash || aiUrl.pathname !== '/') throw new Error('AI_SERVICE_URL must be an HTTP(S) origin');
    assistant = { aiUrl: aiUrl.origin, redisUrl: env.ASSISTANT_REDIS_URL!, verify: verifyFlag === 'true', notes: notesFlag === 'true' };
  }
  return {
    ...(assistant ? { assistant } : {}),
    port: integer(env.PORT, 8088),
    trustProxyHops: nonNegativeInteger(env.TRUST_PROXY_HOPS),
    identityUrl: url(env.IDENTITY_SERVICE_URL, 'http://identity-service:8080'),
    postUrl: url(env.POST_SERVICE_URL, 'http://post-service:3000'),
    socialUrl: url(env.SOCIAL_SERVICE_URL, 'http://social-service:8000'),
    notificationUrl: url(env.NOTIFICATION_SERVICE_URL, 'http://notification-service:8000'),
    messagingUrl: url(env.MESSAGING_SERVICE_URL, 'http://messaging-service:8000'),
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
