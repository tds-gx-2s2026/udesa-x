import { describe, expect, it } from 'vitest';
import { createAppLogger } from '../../src/observability/logger.js';

describe('Pino JSON logs (Clase 9)', () => {
  it('writes JSON with the course fields and redacts sensitive root objects', () => {
    const lines: string[] = [];
    const logger = createAppLogger({ write: (line) => { lines.push(line); } });
    logger.info({ route: '/api/posts/:id', method: 'GET', status: 200, duration_ms: 12,
      request_id: 'request', trace_id: 'trace', span_id: 'span',
      authorization: 'private-token', password: 'private-password', email: 'private@example.com',
      req: { headers: { authorization: 'another-token' } }, body: { content: 'private-content' },
    }, 'HTTP request completed');
    const record = JSON.parse(lines[0]!);
    expect(record).toMatchObject({ level: 'info', service: 'api-gateway', route: '/api/posts/:id', method: 'GET', status: 200,
      duration_ms: 12, request_id: 'request', trace_id: 'trace', span_id: 'span', msg: 'HTTP request completed' });
    expect(Number.isFinite(Date.parse(record.timestamp))).toBe(true);
    for (const secret of ['private-token', 'private-password', 'private@example.com', 'another-token', 'private-content']) expect(lines[0]).not.toContain(secret);
  });
  it('sets severity by Pino method and can flush the default bounded sink', () => {
    const lines: string[] = [];
    const logger = createAppLogger({ write: (line) => { lines.push(line); } });
    logger.warn({ status: 401 }, 'HTTP request completed');
    logger.error({ status: 503 }, 'HTTP request completed');
    expect(lines.map((line) => JSON.parse(line).level)).toEqual(['warn', 'error']);
    expect(() => createAppLogger().flush()).not.toThrow();
  });
});
