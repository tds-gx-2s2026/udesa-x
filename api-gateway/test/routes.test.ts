import { describe, expect, it } from 'vitest';
import { matchPublicRoute, PUBLIC_ROUTES } from '../src/routes.js';

describe('public route allowlist', () => {
  it.each([
    ['POST', '/identity/auth/login', 'identity', '/auth/login'],
    ['POST', '/identity/auth/admin/login', 'identity', '/auth/admin/login'],
    ['GET', '/identity/auth/verify-email', 'identity', '/auth/verify-email'],
    ['PATCH', '/identity/users/me/privacy', 'identity', '/users/me/privacy'],
    ['GET', '/identity/media/default-avatar.svg', 'identity', '/media/default-avatar.svg'],
    ['GET', '/identity/users/search', 'identity', '/users/search'],
    ['GET', '/posts/search', 'post', '/posts/search'],
    ['GET', '/posts/abc', 'post', '/posts/abc'],
    ['DELETE', '/posts/abc', 'post', '/posts/abc'],
    ['POST', '/posts', 'post', '/posts'],
    ['GET', '/posts/feed', 'post', '/posts/feed'],
    ['DELETE', '/posts/507f1f77bcf86cd799439011/retweet', 'post', '/posts/507f1f77bcf86cd799439011/retweet'],
    ['GET', '/posts/507f1f77bcf86cd799439011/replies', 'post', '/posts/507f1f77bcf86cd799439011/replies'],
    ['POST', '/posts/507f1f77bcf86cd799439011/replies', 'post', '/posts/507f1f77bcf86cd799439011/replies'],
    ['GET', '/posts/media/image.jpg', 'post', '/media/image.jpg'],
    ['GET', '/profiles/550e8400-e29b-41d4-a716-446655440000', 'post', '/profiles/550e8400-e29b-41d4-a716-446655440000'],
    ['POST', '/social/follows/550e8400-e29b-41d4-a716-446655440000', 'social', '/follows/550e8400-e29b-41d4-a716-446655440000'],
    ['GET', '/identity/admin/users/lookup', 'identity', '/admin/users/lookup'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/suspend', 'identity', '/admin/users/550e8400-e29b-41d4-a716-446655440000/suspend'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/reactivate', 'identity', '/admin/users/550e8400-e29b-41d4-a716-446655440000/reactivate'],
  ])('maps %s %s', (method, path, service, upstreamPath) => {
    expect(matchPublicRoute(method, path)).toMatchObject({ service, upstreamPath });
  });

  it.each([
    ['GET', '/internal/feed-authors'],
    ['GET', '/identity/auth/admin/login'],
    ['POST', '/identity/auth/admin/anything'],
    ['POST', '/posts/internal/users/550e8400-e29b-41d4-a716-446655440000/deleted'],
    ['POST', '/social/internal/users/550e8400-e29b-41d4-a716-446655440000/deleted'],
    ['POST', '/identity/internal/users/profiles'],
    ['GET', '/actuator/health'],
    ['GET', '/social/health'],
    ['GET', '/posts'],
    ['POST', '/posts/feed'],
    ['DELETE', '/posts/507f1f77bcf86cd799439011/replies'],
    ['POST', '/profiles/550e8400-e29b-41d4-a716-446655440000'],
    ['DELETE', '/posts/search'],
    ['DELETE', '/posts/feed'],
    ['POST', '/identity/users/search'],
    ['GET', '/social/profiles/550e8400-e29b-41d4-a716-446655440000/social'],
    ['GET', '/anything-else'],
    ['GET', '/identity/admin/users'],
    ['POST', '/identity/admin/users/lookup'],
    ['GET', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/suspend'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/delete'],
    ['POST', '/identity/admin/users/not-a-uuid/suspend'],
    ['POST', '/identity/admin/anything'],
  ])('rejects non-allowlisted %s %s', (method, path) => {
    expect(matchPublicRoute(method, path)).toBeNull();
  });

  it.each([
    '/identity/media/../actuator/health',
    '/identity/media/./avatar.svg',
    '/identity/media/%2e%2e/actuator/health',
    '/identity/media/%2E%2E%2Factuator/health',
    '/identity/media/%252e%252e/actuator/health',
    '/identity/media/..;/actuator/health',
    '/identity/media/a%5c..%5cactuator/health',
    '/posts/media/..',
  ])('rejects normalization bypass %s', (path) => {
    expect(matchPublicRoute('GET', path)).toBeNull();
  });

  it('documents every rule with at least one method', () => {
    expect(PUBLIC_ROUTES.every((route) => route.description && route.methods.length > 0)).toBe(true);
  });

  it.each([
    ['GET', '/identity/admin/users/lookup'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/suspend'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/reactivate'],
  ])('restricts %s %s to administrative roles', (method, path) => {
    const match = matchPublicRoute(method, path);
    expect(match?.anonymous).toBe(false);
    expect(match?.roles).toEqual(['MODERATOR', 'SUPERADMIN']);
  });
});
