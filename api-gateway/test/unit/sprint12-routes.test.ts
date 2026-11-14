import { describe, it, expect } from 'vitest';
import { matchPublicRoute } from '../../src/routes.js';
describe('sprint 12 public boundaries', () => {
  const id = '01234567-89ab-cdef-0123-456789abcdef';
  it('allows only the authenticated feedback command', () => {
    expect(matchPublicRoute('POST', '/identity/users/me/feedback')?.service).toBe('identity');
    expect(matchPublicRoute('GET', '/identity/users/me/feedback')).toBeNull();
  });
  it('allows private mute list and canonical mutations, never internal policy', () => {
    expect(matchPublicRoute('GET', '/social/mutes')?.service).toBe('social');
    for (const method of ['POST', 'DELETE']) expect(matchPublicRoute(method, `/social/mutes/${id}`)?.service).toBe('social');
    expect(matchPublicRoute('POST', '/social/mutes/invalid')).toBeNull();
    expect(matchPublicRoute('GET', `/social/internal/users/${id}/muted/${id}`)).toBeNull();
  });
});
