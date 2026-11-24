import type { Telemetry } from './observability/telemetry.js';
import { jwtVerify } from 'jose';
import type { GatewayConfig } from './config.js';
import type { Role, RouteMatch } from './routes.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES = ['USER', 'MODERATOR', 'SUPERADMIN'];
export class AuthenticationError extends Error {
  constructor(public readonly status: 401 | 403 | 503) { super('Authentication failed'); }
}
export function createAuthenticator(config: GatewayConfig, telemetry?: Telemetry) {
  const key = new TextEncoder().encode(config.jwtSecret);
  // Match JJWT Keys.hmacShaKeyFor + signWith(key), without accepting other algorithms.
  const algorithm = key.byteLength >= 64 ? 'HS512' : key.byteLength >= 48 ? 'HS384' : 'HS256';
  return async (authorization: string | undefined, route: RouteMatch): Promise<string | undefined> => {
    if (route.anonymous) return;
    const bearer = /^Bearer ([^\s,]+)$/i.exec(authorization ?? '');
    if (!bearer) throw new AuthenticationError(401);
    let sub: string, sid: string;
    try {
      const { payload } = await jwtVerify(bearer[1]!,  key, {
        algorithms: [algorithm], requiredClaims: ['sub', 'sid', 'role', 'iat', 'exp'],
      });
      if (typeof payload.sub !== 'string' || !UUID.test(payload.sub) ||
          typeof payload.sid !== 'string' || !UUID.test(payload.sid) ||
          typeof payload.role !== 'string' || !ROLES.includes(payload.role) ||
          !Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) throw new Error();
      sub = payload.sub; sid = payload.sid;
    } catch { throw new AuthenticationError(401); }
    let state: Record<string, unknown>;
    try {
      const call = (traceHeaders: Record<string, string>) => fetch(`${config.identityUrl}/internal/auth/session-state`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(config.identityStateTimeoutMs),
        headers: { ...traceHeaders, 'Content-Type': 'application/json', 'X-Internal-Api-Key': config.internalApiKey },
        body: JSON.stringify({ sub, sid }),
      });
      const response = await (telemetry ? telemetry.identity(call) : call({}));
      if (response.status !== 200) throw new Error();
      state = await response.json() as Record<string, unknown>;
      if (!state || typeof state !== 'object' || typeof state.active !== 'boolean') throw new Error();
      if (state.active && (state.sub !== sub || state.sid !== sid || typeof state.role !== 'string' || !ROLES.includes(state.role))) throw new Error();
    } catch { throw new AuthenticationError(503); }
    if (!state.active) throw new AuthenticationError(401);
    if (!route.roles.includes(state.role as Role)) throw new AuthenticationError(403);
    return sub;
  };
}
