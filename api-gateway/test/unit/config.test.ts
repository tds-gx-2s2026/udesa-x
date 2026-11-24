import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';

describe('gateway config', () => {
  it('provides container-friendly defaults', () => {
    expect(loadConfig({ JWT_SECRET: 'a'.repeat(32), INTERNAL_API_KEY: 'test-key' })).toEqual({
      jwtSecret: 'a'.repeat(32), internalApiKey: 'test-key', identityStateTimeoutMs: 2000,
      port: 8088,
      trustProxyHops: 0,
      identityUrl: 'http://identity-service:8080',
      postUrl: 'http://post-service:3000',
      socialUrl: 'http://social-service:8000',
      notificationUrl: 'http://notification-service:8000',
      messagingUrl: 'http://messaging-service:8000',
      corsOrigins: [],
      rateLimitWindowMs: 900_000,
      rateLimitMax: 300,
      mediaRateLimitMax: 1000,
      upstreamTimeoutMs: 30_000,
      requestTimeoutMs: 900_000,
    });
  });

  it('loads explicit environment configuration', () => {
    expect(
      loadConfig({
        JWT_SECRET: 'a'.repeat(32), INTERNAL_API_KEY: 'test-key',
        PORT: '9000',
        TRUST_PROXY_HOPS: '1',
        IDENTITY_SERVICE_URL: 'https://identity.example/',
        POST_SERVICE_URL: 'http://posts:4000',
        SOCIAL_SERVICE_URL: 'http://social:5000/',
        NOTIFICATION_SERVICE_URL: 'https://notifications.example/',
        CORS_ORIGINS: 'https://app.example, https://admin.example ',
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '25',
        MEDIA_RATE_LIMIT_MAX: '400',
        UPSTREAM_TIMEOUT_MS: '2500',
        HTTP_REQUEST_TIMEOUT_MS: '1200000',
      }),
    ).toMatchObject({
      port: 9000,
      trustProxyHops: 1,
      identityUrl: 'https://identity.example',
      postUrl: 'http://posts:4000',
      socialUrl: 'http://social:5000',
      notificationUrl: 'https://notifications.example',
      messagingUrl: 'http://messaging-service:8000',
      corsOrigins: ['https://app.example', 'https://admin.example'],
      rateLimitWindowMs: 60_000,
      rateLimitMax: 25,
      mediaRateLimitMax: 400,
      upstreamTimeoutMs: 2_500,
      requestTimeoutMs: 1_200_000,
    });
  });

  it.each(['0', '-1', '1.2', 'invalid'])('rejects invalid positive integers: %s', (value) => {
    expect(() => loadConfig({ PORT: value })).toThrow('Expected a positive integer');
  });

  it.each(['0', '-1', '1.5', 'quince'])('names HTTP_REQUEST_TIMEOUT_MS when it is invalid: %s', (value) => {
    expect(() => loadConfig({ JWT_SECRET: 'a'.repeat(32), INTERNAL_API_KEY: 'test-key', HTTP_REQUEST_TIMEOUT_MS: value }))
      .toThrow(`HTTP_REQUEST_TIMEOUT_MS: Expected a positive integer, received: ${value}`);
  });

  it.each(['-1', '1.2', '', 'true', '9007199254740992'])('rejects invalid proxy hops: %s', (value) => {
    expect(() => loadConfig({ TRUST_PROXY_HOPS: value })).toThrow('non-negative integer');
  });

  it.each(['ftp://service', 'not-a-url'])('rejects invalid service URLs: %s', (value) => {
    expect(() => loadConfig({ IDENTITY_SERVICE_URL: value })).toThrow();
  });

  it.each(['ftp://service', 'not-a-url'])('rejects invalid notification service URLs: %s', (value) => {
    expect(() => loadConfig({
      JWT_SECRET: 'a'.repeat(32), INTERNAL_API_KEY: 'test-key', NOTIFICATION_SERVICE_URL: value,
    })).toThrow();
  });

  describe('assistant configuration', () => {
    const secrets = { JWT_SECRET: 'a'.repeat(32), INTERNAL_API_KEY: 'test-key' };

    it('requires opting in even when an upstream is configured', () => {
      expect(loadConfig({ ...secrets, AI_SERVICE_URL: 'http://ai-service:3000' }).aiServiceUrl).toBeUndefined();
      expect(loadConfig({ ...secrets, AI_ASSISTANT_ENABLED: 'false', AI_SERVICE_URL: 'invalid' }).aiServiceUrl).toBeUndefined();
    });

    it('canonicalizes the configured origin', () => {
      expect(loadConfig({ ...secrets, AI_ASSISTANT_ENABLED: 'true', AI_SERVICE_URL: 'http://ai-service:3000/' }).aiServiceUrl)
        .toBe('http://ai-service:3000');
    });

    it('rejects an invalid feature flag', () => {
      expect(() => loadConfig({ ...secrets, AI_ASSISTANT_ENABLED: 'yes' })).toThrow('AI_ASSISTANT_ENABLED');
    });

    it.each([undefined, 'invalid', 'ftp://ai', 'http://user:pass@ai', 'http://ai/path', 'http://ai/?x=y', 'http://ai/#hash'])(
      'requires a plain HTTP(S) origin when enabled (%s)', (origin) => {
        expect(() => loadConfig({ ...secrets, AI_ASSISTANT_ENABLED: 'true', AI_SERVICE_URL: origin })).toThrow('AI_SERVICE_URL');
      },
    );
  });
});

it.each([{}, {JWT_SECRET:'short',INTERNAL_API_KEY:'key'}, {JWT_SECRET:'a'.repeat(32)}])('fails startup without valid server credentials: %j', env => {
  expect(() => loadConfig(env)).toThrow(/JWT_SECRET|INTERNAL_API_KEY/);
});
