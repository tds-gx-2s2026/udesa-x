import { SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthenticationError, createAuthenticator } from '../../src/auth.js';
import type { GatewayConfig } from '../../src/config.js';
import { matchPublicRoute, type RouteMatch } from '../../src/routes.js';

const sub = '550e8400-e29b-41d4-a716-446655440000';
const sid = '550e8400-e29b-41d4-a716-446655440001';
const secret = 's'.repeat(32);
const config = {
  jwtSecret: secret, internalApiKey: 'internal-test', identityStateTimeoutMs: 100, identityUrl: 'http://identity.invalid',
} as GatewayConfig;
const protectedRoute = matchPublicRoute('GET', '/posts/feed')!;
const superadminRoute: RouteMatch = { ...protectedRoute, roles: ['SUPERADMIN'] };
const anonymousRoute = matchPublicRoute('POST', '/identity/auth/login')!;
const claims = () => ({ sub, sid, role: 'USER', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60 });
async function bearer(payload: Record<string, unknown> = claims(), key = secret, alg = 'HS256') {
  return `Bearer ${await new SignJWT(payload).setProtectedHeader({ alg }).sign(new TextEncoder().encode(key))}`;
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => json({ active: true, sub, sid, role: 'USER' }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

const authenticate = createAuthenticator(config);
const rejectsWith = (status: number, promise: Promise<void>) =>
  expect(promise).rejects.toSatisfy((error) => error instanceof AuthenticationError && error.status === status);

describe('authenticator', () => {
  it('lets anonymous routes through without a token or a state lookup', async () => {
    await expect(authenticate(undefined, anonymousRoute)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks Identity for the live state of the token session with the internal key only', async () => {
    await expect(authenticate(await bearer(), protectedRoute)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://identity.invalid/internal/auth/session-state');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Internal-Api-Key': 'internal-test' });
    expect(JSON.parse(init.body as string)).toEqual({ sub, sid });
  });

  it.each([
    ['no header', undefined],
    ['empty header', ''],
    ['another scheme', `Basic ${btoa('ana:secret')}`],
    ['two tokens', 'Bearer a, Bearer b'],
  ])('returns 401 for %s', async (_case, authorization) => {
    await rejectsWith(401, authenticate(authorization, protectedRoute));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts the bearer scheme in any case', async () => {
    await expect(authenticate((await bearer()).replace('Bearer', 'bEaReR'), protectedRoute)).resolves.toBeUndefined();
  });

  it.each([
    ['a malformed token', async () => 'Bearer not-a-jwt'],
    ['a token signed with another key', () => bearer(claims(), 'x'.repeat(32))],
    ['an expired token', () => bearer({ ...claims(), exp: 1 })],
    ['a token without exp', () => bearer({ ...claims(), exp: undefined })],
    ['a token without sid', () => bearer({ ...claims(), sid: undefined })],
    ['a non-UUID sub', () => bearer({ ...claims(), sub: 'not-uuid' })],
    ['a non-UUID sid', () => bearer({ ...claims(), sid: 'not-uuid' })],
    ['an unknown role', () => bearer({ ...claims(), role: 'SERVICE' })],
    ['a non-string role', () => bearer({ ...claims(), role: 1 })],
    ['a non-numeric iat', () => bearer({ ...claims(), iat: 'yesterday' })],
    ['another HMAC algorithm', () => bearer(claims(), 's'.repeat(64), 'HS512')],
  ])('returns 401 for %s without asking Identity', async (_case, authorization) => {
    await rejectsWith(401, authenticate(await authorization(), protectedRoute));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([[32, 'HS256'], [48, 'HS384'], [64, 'HS512']] as const)('uses the JJWT algorithm for a %s-byte key', async (bytes, alg) => {
    const key = 's'.repeat(bytes);
    await expect(createAuthenticator({ ...config, jwtSecret: key })(await bearer(claims(), key, alg), protectedRoute)).resolves.toBeUndefined();
  });

  it('returns 401 when Identity reports the session as inactive', async () => {
    fetchMock.mockResolvedValue(json({ active: false }));
    await rejectsWith(401, authenticate(await bearer(), protectedRoute));
  });

  it.each([401, 403, 500, 503, 302, 204])('maps state status %s to 503, not to a logout', async (status) => {
    fetchMock.mockResolvedValue(new Response(status === 204 ? null : '{}', { status }));
    await rejectsWith(503, authenticate(await bearer(), protectedRoute));
  });

  it.each([
    null, 'active', {}, { active: 'true' },
    { active: true, sub, sid, role: 'SERVICE' },
    { active: true, sub, sid, role: 1 },
    { active: true, sub: sid, sid, role: 'USER' },
    { active: true, sub, sid: sub, role: 'USER' },
  ])('fails closed with 503 on malformed state %j', async (body) => {
    fetchMock.mockResolvedValue(json(body));
    await rejectsWith(503, authenticate(await bearer(), protectedRoute));
  });

  it('fails closed with 503 when the state body is not JSON', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }));
    await rejectsWith(503, authenticate(await bearer(), protectedRoute));
  });

  it('fails closed with 503 when Identity times out or is unreachable', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    await rejectsWith(503, authenticate(await bearer(), protectedRoute));
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await rejectsWith(503, authenticate(await bearer(), protectedRoute));
  });

  it('authorizes with the current role from Identity, not the role in the JWT', async () => {
    await rejectsWith(403, authenticate(await bearer({ ...claims(), role: 'SUPERADMIN' }), superadminRoute));
    fetchMock.mockResolvedValue(json({ active: true, sub, sid, role: 'SUPERADMIN' }));
    await expect(authenticate(await bearer(), superadminRoute)).resolves.toBeUndefined();
  });

  it('checks the role only after confirming the session is active', async () => {
    fetchMock.mockResolvedValue(json({ active: false, role: 'USER' }));
    await rejectsWith(401, authenticate(await bearer(), superadminRoute));
  });
});
