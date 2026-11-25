import { describe, expect, it } from 'vitest';
import { isMediaRead, matchPublicRoute, PUBLIC_ROUTES } from '../../src/routes.js';

describe('public route allowlist', () => {
  it('exposes trending only for GET and reserves it from post deletion', () => {
    expect(matchPublicRoute('GET', '/posts/trending')).toMatchObject({ service: 'post', upstreamPath: '/posts/trending' });
    expect(matchPublicRoute('DELETE', '/posts/trending')).toBeNull();
    expect(matchPublicRoute('POST', '/posts/trending')).toBeNull();
  });

  it('exposes the For You feed only for GET and reserves it from post deletion', () => {
    const route = matchPublicRoute('GET', '/posts/for-you');
    expect(route).toMatchObject({ service: 'post', upstreamPath: '/posts/for-you' });
    expect(matchPublicRoute('GET', '/posts/for-you/')).toMatchObject({ upstreamPath: '/posts/for-you' });
    expect(matchPublicRoute('DELETE', '/posts/for-you')).toBeNull();
    expect(matchPublicRoute('POST', '/posts/for-you')).toBeNull();
  });

  it.each([
    ['POST', '/identity/auth/login', 'identity', '/auth/login'],
    ['POST', '/identity/auth/admin/login', 'identity', '/auth/admin/login'],
    ['POST', '/identity/auth/admin/first-password', 'identity', '/auth/admin/first-password'],
    ['GET', '/identity/admin/admins', 'identity', '/admin/admins'],
    ['POST', '/identity/admin/admins', 'identity', '/admin/admins'],
    ['POST', '/identity/admin/admins/550e8400-e29b-41d4-a716-446655440000/temporary-password', 'identity', '/admin/admins/550e8400-e29b-41d4-a716-446655440000/temporary-password'],
    ['GET', '/identity/auth/verify-email', 'identity', '/auth/verify-email'],
    ['GET', '/identity/auth/reset-password', 'identity', '/auth/reset-password'],
    ['POST', '/identity/auth/reset-password', 'identity', '/auth/reset-password'],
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
    ['PUT', '/posts/507f1f77bcf86cd799439011/bookmark', 'post', '/posts/507f1f77bcf86cd799439011/bookmark'],
    ['DELETE', '/posts/507f1f77bcf86cd799439011/bookmark', 'post', '/posts/507f1f77bcf86cd799439011/bookmark'],
    ['GET', '/posts/bookmarks', 'post', '/posts/bookmarks'],
    ['GET', '/profiles/550e8400-e29b-41d4-a716-446655440000', 'post', '/profiles/550e8400-e29b-41d4-a716-446655440000'],
    ['POST', '/social/follows/550e8400-e29b-41d4-a716-446655440000', 'social', '/follows/550e8400-e29b-41d4-a716-446655440000'],
    ['GET', '/identity/admin/users/lookup', 'identity', '/admin/users/lookup'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/suspend', 'identity', '/admin/users/550e8400-e29b-41d4-a716-446655440000/suspend'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/reactivate', 'identity', '/admin/users/550e8400-e29b-41d4-a716-446655440000/reactivate'],
    ['GET', '/social/blocks', 'social', '/blocks'],
    ['POST', '/social/blocks/550e8400-e29b-41d4-a716-446655440000', 'social', '/blocks/550e8400-e29b-41d4-a716-446655440000'],
    ['DELETE', '/social/blocks/550E8400-E29B-41D4-A716-446655440000', 'social', '/blocks/550E8400-E29B-41D4-A716-446655440000'],
    ['GET', '/social/follow-requests', 'social', '/follow-requests'],
    ['POST', '/social/follow-requests/550e8400-e29b-41d4-a716-446655440000/approve', 'social', '/follow-requests/550e8400-e29b-41d4-a716-446655440000/approve'],
    ['DELETE', '/social/follow-requests/550E8400-E29B-41D4-A716-446655440000', 'social', '/follow-requests/550E8400-E29B-41D4-A716-446655440000'],
    ['GET', '/social/profiles/550e8400-e29b-41d4-a716-446655440000/followers', 'social', '/profiles/550e8400-e29b-41d4-a716-446655440000/followers'],
    ['GET', '/social/profiles/550e8400-e29b-41d4-a716-446655440000/following', 'social', '/profiles/550e8400-e29b-41d4-a716-446655440000/following'],
    ['GET', '/identity/admin/users/export', 'identity', '/admin/users/export'],
    ['GET', '/identity/admin/audit-logs', 'identity', '/admin/audit-logs'],
    ['GET', '/identity/admin/audit-logs/', 'identity', '/admin/audit-logs'],
    ['GET', '/identity/admin/feedback', 'identity', '/admin/feedback'],
    ['POST', '/identity/admin/feedback/550e8400-e29b-41d4-a716-446655440000/read', 'identity', '/admin/feedback/550e8400-e29b-41d4-a716-446655440000/read'],
    ['POST', '/identity/admin/feedback/550E8400-E29B-41D4-A716-446655440000/resolve', 'identity', '/admin/feedback/550E8400-E29B-41D4-A716-446655440000/resolve'],
    ['POST', '/social/reports/550e8400-e29b-41d4-a716-446655440000', 'social', '/reports/550e8400-e29b-41d4-a716-446655440000'],
    ['GET', '/social/admin/reports', 'social', '/admin/reports'],
    ['GET', '/social/admin/reports/cases', 'social', '/admin/reports/cases'],
    ['POST', '/social/admin/reports/550e8400-e29b-41d4-a716-446655440000/dismiss', 'social', '/admin/reports/550e8400-e29b-41d4-a716-446655440000/dismiss'],
    ['POST', '/social/admin/reports/cases/550e8400-e29b-41d4-a716-446655440000/resolve', 'social', '/admin/reports/cases/550e8400-e29b-41d4-a716-446655440000/resolve'],
    ['GET', '/identity/admin/users', 'identity', '/admin/users'],
    ['GET', '/identity/admin/users/', 'identity', '/admin/users'],
    ['GET', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000', 'identity', '/admin/users/550e8400-e29b-41d4-a716-446655440000'],
  ])('maps %s %s', (method, path, service, upstreamPath) => {
    expect(matchPublicRoute(method, path)).toMatchObject({ service, upstreamPath });
  });

  it.each([
    ['GET', '/internal/feed-authors'],
    ['GET', '/identity/auth/admin/login'],
    ['POST', '/identity/auth/admin/anything'],
    ['GET', '/identity/auth/admin/first-password'],
    ['GET', '/identity/auth/forgot-password'],
    ['PUT', '/identity/auth/reset-password'],
    ['GET', '/identity/auth/reset-password/extra'],
    ['DELETE', '/identity/admin/admins'],
    ['GET', '/identity/admin/admins/550e8400-e29b-41d4-a716-446655440000'],
    ['GET', '/identity/admin/admins/550e8400-e29b-41d4-a716-446655440000/temporary-password'],
    ['POST', '/identity/admin/admins/not-a-uuid/temporary-password'],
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
    ['GET', '/posts/507f1f77bcf86cd799439011/bookmark'],
    ['POST', '/posts/bookmarks'],
    ['DELETE', '/posts/bookmarks'],
    ['POST', '/identity/users/search'],
    ['GET', '/social/profiles/550e8400-e29b-41d4-a716-446655440000/social'],
    ['GET', '/social/reports/550e8400-e29b-41d4-a716-446655440000'],
    ['POST', '/social/reports/not-a-uuid'],
    ['POST', '/social/admin/reports'],
    ['GET', '/social/admin/reports/550e8400-e29b-41d4-a716-446655440000/dismiss'],
    ['POST', '/social/admin/reports/not-a-uuid/dismiss'],
    ['POST', '/social/admin/reports/cases'],
    ['DELETE', '/social/admin/reports/cases/550e8400-e29b-41d4-a716-446655440000/resolve'],
    ['POST', '/social/blocks'],
    ['DELETE', '/social/blocks'],
    ['GET', '/social/blocks/550e8400-e29b-41d4-a716-446655440000'],
    ['PUT', '/social/blocks/550e8400-e29b-41d4-a716-446655440000'],
    ['POST', '/social/blocks/not-a-uuid'],
    ['POST', '/social/blocks/----'],
    ['DELETE', '/social/blocks/550e8400e29b41d4a716446655440000'],
    ['POST', '/social/blocks/550e8400-e29b-41d4-a716-446655440000/extra'],
    ['GET', '/social/blocks/internal'],
    ['POST', '/social/follow-requests'],
    ['DELETE', '/social/follow-requests'],
    ['GET', '/social/follow-requests/550e8400-e29b-41d4-a716-446655440000'],
    ['POST', '/social/follow-requests/550e8400-e29b-41d4-a716-446655440000'],
    ['GET', '/social/follow-requests/550e8400-e29b-41d4-a716-446655440000/approve'],
    ['DELETE', '/social/follow-requests/550e8400-e29b-41d4-a716-446655440000/approve'],
    ['POST', '/social/follow-requests/not-a-uuid/approve'],
    ['DELETE', '/social/follow-requests/not-a-uuid'],
    ['POST', '/social/follow-requests/550e8400-e29b-41d4-a716-446655440000/reject'],
    ['POST', '/social/profiles/550e8400-e29b-41d4-a716-446655440000/followers'],
    ['GET', '/social/profiles/not-a-uuid/followers'],
    ['GET', '/social/profiles/550e8400-e29b-41d4-a716-446655440000/blocked'],
    ['GET', '/social/internal/users/550e8400-e29b-41d4-a716-446655440000/blocked-ids'],
    ['GET', '/anything-else'],
    ['POST', '/identity/admin/users'],
    ['DELETE', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000'],
    ['PATCH', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000'],
    ['GET', '/identity/admin/users/not-a-uuid'],
    ['GET', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/extra'],
    ['POST', '/identity/admin/users/lookup'],
    ['GET', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/suspend'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/delete'],
    ['POST', '/identity/admin/users/not-a-uuid/suspend'],
    ['POST', '/identity/admin/anything'],
    ['POST', '/identity/admin/users/export'],
    ['GET', '/identity/admin/users/export/all'],
    ['GET', '/identity/admin/users/EXPORT'],
    ['POST', '/identity/admin/audit-logs'],
    ['PUT', '/identity/admin/audit-logs'],
    ['PATCH', '/identity/admin/audit-logs'],
    ['DELETE', '/identity/admin/audit-logs'],
    ['HEAD', '/identity/admin/audit-logs'],
    ['POST', '/identity/admin/feedback'],
    ['GET', '/identity/admin/feedback/550e8400-e29b-41d4-a716-446655440000/read'],
    ['POST', '/identity/admin/feedback/not-a-uuid/resolve'],
    ['POST', '/identity/admin/feedback/550e8400-e29b-41d4-a716-446655440000/reopen'],
    ['DELETE', '/identity/admin/feedback/550e8400-e29b-41d4-a716-446655440000'],
    ['POST', '/identity/admin/audit-logs/'],
    ['PUT', '/identity/admin/audit-logs/'],
    ['PATCH', '/identity/admin/audit-logs/'],
    ['DELETE', '/identity/admin/audit-logs/'],
    ['HEAD', '/identity/admin/audit-logs/'],
    ['GET', '/identity/admin/audit-logs/42'],
    ['GET', '/identity/admin/audit-logs/extra'],
    ['GET', '/identity/admin/audit-logs//'],
    ['GET', '/identity/admin/audit-logs-extra'],
    ['GET', '/identity/admin/AUDIT-LOGS'],
    ['GET', '/identity/ADMIN/audit-logs'],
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

  it('matches GET /posts/bookmarks with "Bookmarks list" and not "Read or delete post"', () => {
    expect(matchPublicRoute('GET', '/posts/bookmarks')?.description).toBe('Bookmarks list');
    expect(matchPublicRoute('GET', '/posts/bookmarks/')?.upstreamPath).toBe('/posts/bookmarks');
  });

  it.each([
    ['PUT', '/posts/507f1f77bcf86cd799439011/bookmark'],
    ['DELETE', '/posts/507f1f77bcf86cd799439011/bookmark'],
    ['GET', '/posts/bookmarks'],
  ])('keeps the bookmark route %s %s authenticated', (method, path) => {
    expect(matchPublicRoute(method, path)?.anonymous).toBe(false);
  });

  it('restricts administrator management to SUPERADMIN and keeps the password change anonymous', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    expect(matchPublicRoute('POST', '/identity/admin/admins')).toMatchObject({ anonymous: false, roles: ['SUPERADMIN'] });
    expect(matchPublicRoute('GET', '/identity/admin/admins')).toMatchObject({ anonymous: false, roles: ['SUPERADMIN'] });
    expect(matchPublicRoute('POST', `/identity/admin/admins/${id}/temporary-password`))
      .toMatchObject({ anonymous: false, roles: ['SUPERADMIN'] });
    expect(matchPublicRoute('POST', '/identity/auth/admin/first-password')).toMatchObject({ anonymous: true });
  });

  it.each([
    ['GET', '/identity/auth/verify-email'],
    ['GET', '/identity/auth/reset-password'],
    ['POST', '/identity/auth/reset-password'],
  ])('keeps the email link %s %s anonymous', (method, path) => {
    expect(matchPublicRoute(method, path)).toMatchObject({ anonymous: true, service: 'identity' });
  });

  it.each([
    ['GET', '/posts/feed/', '/posts/feed'],
    ['GET', '/identity/users/me/', '/users/me'],
    ['GET', '/social/blocks/', '/blocks'],
  ])('strips the trailing slash from the upstream path of %s %s', (method, path, upstreamPath) => {
    expect(matchPublicRoute(method, path)?.upstreamPath).toBe(upstreamPath);
  });

  it('documents every rule with at least one method', () => {
    expect(PUBLIC_ROUTES.every((route) => route.description && route.methods.length > 0)).toBe(true);
  });

  it.each([
    ['GET', '/identity/admin/users/lookup'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/suspend'],
    ['POST', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000/reactivate'],
    ['GET', '/social/admin/reports'],
    ['GET', '/social/admin/reports/cases'],
    ['POST', '/social/admin/reports/550e8400-e29b-41d4-a716-446655440000/dismiss'],
    ['POST', '/social/admin/reports/cases/550e8400-e29b-41d4-a716-446655440000/resolve'],
    ['GET', '/identity/admin/users'],
    ['GET', '/identity/admin/users/550e8400-e29b-41d4-a716-446655440000'],
    ['GET', '/identity/admin/feedback'],
    ['POST', '/identity/admin/feedback/550e8400-e29b-41d4-a716-446655440000/read'],
    ['POST', '/identity/admin/feedback/550e8400-e29b-41d4-a716-446655440000/resolve'],
  ])('restricts %s %s to administrative roles', (method, path) => {
    const match = matchPublicRoute(method, path);
    expect(match?.anonymous).toBe(false);
    expect(match?.roles).toEqual(['MODERATOR', 'SUPERADMIN']);
  });

  it.each([
    ['GET', '/identity/media/avatars/a.jpg', true],
    ['GET', '/posts/media/a.jpg', true],
    ['get', '/posts/media/a.jpg', true],
    ['PUT', '/identity/media/avatars/a.jpg', false],
    ['GET', '/posts/media/a/b.jpg', false],
    ['GET', '/identity/users/me/avatar', false],
    ['GET', '/posts/feed', false],
  ])('classifies %s %s as media read: %s', (method, path, expected) => {
    expect(isMediaRead(method, path)).toBe(expected);
  });

  it('restricts the user export to SUPERADMIN (#169)', () => {
    const match = matchPublicRoute('GET', '/identity/admin/users/export');
    expect(match?.anonymous).toBe(false);
    expect(match?.roles).toEqual(['SUPERADMIN']);
  });

  it.each(['/identity/admin/audit-logs', '/identity/admin/audit-logs/'])('restricts GET %s to SUPERADMIN (#55)', (path) => {
    const match = matchPublicRoute('GET', path);
    expect(match?.anonymous).toBe(false);
    expect(match?.roles).toEqual(['SUPERADMIN']);
  });
});

describe('notification center allowlist (#47)', () => {
  const id = '507f1f77bcf86cd799439011';
  const routes = [
    ['GET', '/notifications'],
    ['GET', '/notifications/unread-count'],
    ['PATCH', `/notifications/${id}/read`],
    ['POST', '/notifications/read-all'],
    ['DELETE', `/notifications/${id}`],
  ] as const;

  it.each(routes)('keeps %s %s authenticated and preserves its path', (method, path) => {
    for (const suffix of ['', '/']) {
      expect(matchPublicRoute(method, `${path}${suffix}`)).toMatchObject({
        service: 'notification', upstreamPath: path, anonymous: false,
        roles: ['USER', 'MODERATOR', 'SUPERADMIN'],
      });
    }
  });

  it.each(routes)('rejects other methods for %s %s', (allowedMethod, path) => {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      if (method !== allowedMethod) expect(matchPublicRoute(method, path)).toBeNull();
    }
  });

  it.each([id.toUpperCase(), '507F1f77bCf86cD799439011'])('accepts hexadecimal ObjectId %s without changing its case', (notificationId) => {
    for (const [method, suffix] of [['PATCH', '/read'], ['DELETE', '']] as const) {
      const path = `/notifications/${notificationId}${suffix}`;
      expect(matchPublicRoute(method, path)).toMatchObject({ service: 'notification', upstreamPath: path });
    }
  });

  it.each([
    'not-an-objectid', '550e8400-e29b-41d4-a716-446655440000',
    id.slice(1), `${id}0`, '507g1f77bcf86cd799439011',
    'unread-count', 'read-all', 'devices', 'internal', 'preferences',
  ])('rejects invalid notification id %s', (notificationId) => {
    expect(matchPublicRoute('PATCH', `/notifications/${notificationId}/read`)).toBeNull();
    expect(matchPublicRoute('DELETE', `/notifications/${notificationId}`)).toBeNull();
  });

  it.each([
    ['GET', `/notifications/${id}`],
    ['PATCH', `/notifications/${id}/read/extra`],
    ['DELETE', `/notifications/${id}/extra`],
    ['GET', '/notifications/extra'],
    ['GET', '/notifications//'],
    ['GET', '/notifications/unread-count/extra'],
    ['POST', '/notifications/read-all/extra'],
    ['POST', '/notifications/devices'],
    ['DELETE', `/notifications/devices/${id}`],
    ['POST', '/internal/events'],
    ['POST', '/notification/internal/events'],
    ['POST', '/notifications/internal/events'],
  ])('does not expose %s %s', (method, path) => {
    expect(matchPublicRoute(method, path)).toBeNull();
  });
});

describe('notification preferences allowlist (#49)', () => {
  const path = '/notifications/preferences';

  it.each(['GET', 'PATCH'])('keeps %s authenticated and preserves its path', (method) => {
    for (const suffix of ['', '/']) {
      expect(matchPublicRoute(method, `${path}${suffix}`)).toMatchObject({
        service: 'notification', upstreamPath: path, anonymous: false,
        roles: ['USER', 'MODERATOR', 'SUPERADMIN'],
      });
    }
  });

  it.each(['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS'])('rejects %s', (method) => {
    expect(matchPublicRoute(method, path)).toBeNull();
  });

  it.each([`${path}/extra`, '/notifications/preference', '/notifications/preferences//'])('does not expose %s', (other) => {
    expect(matchPublicRoute('GET', other)).toBeNull();
  });
});

describe('device registration allowlist (#148)', () => {
  it.each(['a', 'installation_1.test-2', '550e8400-e29b-41d4-a716-446655440000', 'x'.repeat(128)])('protects PUT and DELETE for installation %s', (id) => {
    for (const method of ['PUT', 'DELETE']) {
      expect(matchPublicRoute(method, `/devices/${id}/`)).toMatchObject({
        service: 'notification', upstreamPath: `/devices/${id}`, anonymous: false,
        roles: ['USER', 'MODERATOR', 'SUPERADMIN'],
      });
    }
  });

  it.each(['', '.', '..', 'x'.repeat(129), 'a b', 'a%2fb', 'a/b', 'a;b', 'a\\b'])('rejects unsafe installation id %s', (id) => {
    for (const method of ['PUT', 'DELETE']) expect(matchPublicRoute(method, `/devices/${id}`)).toBeNull();
  });

  it.each(['GET', 'POST', 'PATCH'])('does not expose %s on devices', (method) => {
    expect(matchPublicRoute(method, '/devices/installation-1')).toBeNull();
  });
});
