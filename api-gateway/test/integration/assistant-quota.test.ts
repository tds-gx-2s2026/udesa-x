import { randomUUID } from 'node:crypto';
import { createClient } from '@redis/client';
import { describe, expect, it } from 'vitest';
import { createAssistantQuota } from '../../src/assistant-quota.js';
const endpoint = process.env.REDIS_TEST_URL;
describe.skipIf(!endpoint)('real Redis assistant quota', () => {
  it('shares the 20-query budget across concurrent gateway instances and reconnects', async () => {
    const subject = randomUUID();
    const a = createAssistantQuota(endpoint!), b = createAssistantQuota(endpoint!);
    try {
      const results = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? a : b).consume(subject)));
      expect(results.filter((r) => r.allowed)).toHaveLength(20);
      expect(results.every((r) => r.retryAfter > 0 && r.retryAfter <= 86400)).toBe(true);
      a.close();
      const restarted = createAssistantQuota(endpoint!);
      try { expect((await restarted.consume(subject)).allowed).toBe(false); } finally { restarted.close(); }
    } finally { a.close(); b.close(); }
  });
  it('atomically enforces 10 verifications within 20 total queries, independently per user', async () => {
    const subject = randomUUID(), other = randomUUID();
    const quota = createAssistantQuota(endpoint!);
    try {
      for (let i = 0; i < 10; i++) expect((await quota.consume(subject, true)).allowed).toBe(true);
      expect((await quota.consume(subject, true)).allowed).toBe(false);
      for (let i = 0; i < 10; i++) expect((await quota.consume(subject)).allowed).toBe(true);
      expect((await quota.consume(subject)).allowed).toBe(false);
      expect((await quota.consume(other, true)).allowed).toBe(true);
      const inspector = createClient({ url: endpoint }); await inspector.connect();
      try {
        const days = Math.floor(Date.now() / 86400_000);
        expect(await inspector.hGet(`ai:quota:${subject}:${days}`, 'total')).toBe('20');
        expect(await inspector.hGet(`ai:quota:${subject}:${days}`, 'verify')).toBe('10');
        expect(await inspector.ttl(`ai:quota:${subject}:${days}`)).toBeGreaterThan(0);
      } finally { inspector.destroy(); }
    } finally { quota.close(); }
  });
  it('works with the restricted production ACL and cannot write outside quota keys', async () => {
    const admin = createClient({ url: endpoint }); await admin.connect();
    const name = `qa-${randomUUID()}`, password = randomUUID();
    const url = new URL(endpoint!); url.username = name; url.password = password;
    const quota = createAssistantQuota(url.toString());
    const restricted = createClient({ url: url.toString() });
    try {
      await admin.sendCommand(['ACL', 'SETUSER', name, 'reset', 'on', '>' + password, '~ai:quota:*', '+eval', '+hget', '+hincrby', '+expireat', '+time', '+ping', '+hello', '+client|setinfo', '+client|setname']);
      expect((await quota.consume(randomUUID())).allowed).toBe(true);
      await restricted.connect();
      await expect(restricted.set('other-service:key', 'value')).rejects.toThrow();
    } finally {
      quota.close(); if (restricted.isOpen) restricted.destroy();
      await admin.sendCommand(['ACL', 'DELUSER', name]); admin.destroy();
    }
  });

});
