import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('gateway config', () => {
  it('provides container-friendly defaults', () => {
    expect(loadConfig({})).toEqual({
      port: 8088,
      identityUrl: 'http://identity-service:8080',
      postUrl: 'http://post-service:3000',
      socialUrl: 'http://social-service:8000',
      corsOrigins: [],
      rateLimitWindowMs: 900_000,
      rateLimitMax: 100,
      upstreamTimeoutMs: 5_000,
    });
  });

  it('loads explicit environment configuration', () => {
    expect(
      loadConfig({
        PORT: '9000',
        IDENTITY_SERVICE_URL: 'https://identity.example/',
        POST_SERVICE_URL: 'http://posts:4000',
        SOCIAL_SERVICE_URL: 'http://social:5000/',
        CORS_ORIGINS: 'https://app.example, https://admin.example ',
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '25',
        UPSTREAM_TIMEOUT_MS: '2500',
      }),
    ).toMatchObject({
      port: 9000,
      identityUrl: 'https://identity.example',
      postUrl: 'http://posts:4000',
      socialUrl: 'http://social:5000',
      corsOrigins: ['https://app.example', 'https://admin.example'],
      rateLimitWindowMs: 60_000,
      rateLimitMax: 25,
      upstreamTimeoutMs: 2_500,
    });
  });

  it.each(['0', '-1', '1.2', 'invalid'])('rejects invalid positive integers: %s', (value) => {
    expect(() => loadConfig({ PORT: value })).toThrow('Expected a positive integer');
  });

  it.each(['ftp://service', 'not-a-url'])('rejects invalid service URLs: %s', (value) => {
    expect(() => loadConfig({ IDENTITY_SERVICE_URL: value })).toThrow();
  });
});
