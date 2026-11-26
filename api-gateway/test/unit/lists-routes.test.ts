import { describe, it, expect } from 'vitest';
import { matchPublicRoute } from '../../src/routes.js';

describe('custom lists public routes (#42)', () => {
  const id = '01234567-89ab-cdef-0123-456789abcdef';
  const userId = 'fedcba98-7654-3210-fedc-ba9876543210';

  it('routes the collection to social', () => {
    for (const method of ['GET', 'POST']) {
      const match = matchPublicRoute(method, '/social/lists');
      expect(match?.service).toBe('social');
      expect(match?.upstreamPath).toBe('/lists');
    }
    expect(matchPublicRoute('PUT', '/social/lists')).toBeNull();
  });

  it('routes a single list mutation, but not a read by id', () => {
    for (const method of ['PATCH', 'DELETE']) {
      expect(matchPublicRoute(method, `/social/lists/${id}`)?.upstreamPath).toBe(`/lists/${id}`);
    }
    expect(matchPublicRoute('GET', `/social/lists/${id}`)).toBeNull();
    expect(matchPublicRoute('POST', '/social/lists/invalid')).toBeNull();
  });

  it('routes the member list and member mutations', () => {
    expect(matchPublicRoute('GET', `/social/lists/${id}/members`)?.service).toBe('social');
    expect(matchPublicRoute('POST', `/social/lists/${id}/members`)).toBeNull();
    for (const method of ['PUT', 'DELETE']) {
      const match = matchPublicRoute(method, `/social/lists/${id}/members/${userId}`);
      expect(match?.service).toBe('social');
      expect(match?.upstreamPath).toBe(`/lists/${id}/members/${userId}`);
    }
    expect(matchPublicRoute('PUT', `/social/lists/${id}/members/invalid`)).toBeNull();
  });

  it('matches on the path only, so ?member and ?cursor are allowed', () => {
    // Express hands the gateway request.path without the query; app.ts re-appends it upstream.
    const url = new URL(`http://gateway/social/lists?member=${userId}`);
    expect(matchPublicRoute('GET', url.pathname)?.service).toBe('social');
    const members = new URL(`http://gateway/social/lists/${id}/members?cursor=x`);
    expect(matchPublicRoute('GET', members.pathname)?.service).toBe('social');
  });

  it('serves the list feed from post and keeps it read-only', () => {
    const match = matchPublicRoute('GET', `/posts/feed/lists/${id}`);
    expect(match?.service).toBe('post');
    expect(match?.upstreamPath).toBe(`/posts/feed/lists/${id}`);
    expect(matchPublicRoute('POST', `/posts/feed/lists/${id}`)).toBeNull();
  });

  it('never exposes internal routes', () => {
    expect(matchPublicRoute('GET', `/social/internal/lists/${id}/feed-authors`)).toBeNull();
  });
});
