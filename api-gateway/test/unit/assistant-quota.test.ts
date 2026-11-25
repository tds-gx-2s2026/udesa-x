import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const client = vi.hoisted(() => ({ isOpen: false, isReady: false, on: vi.fn(), connect: vi.fn(), eval: vi.fn(), destroy: vi.fn() }));
vi.mock('@redis/client', () => ({ createClient: vi.fn(() => client) }));
import { createAssistantQuota, QUOTA_SCRIPT } from '../../src/assistant-quota.js';
const subject = '11111111-1111-4111-8111-111111111111';
beforeEach(() => {
  vi.resetAllMocks(); client.isOpen = false; client.isReady = false;
  client.connect.mockImplementation(async () => { client.isOpen = true; client.isReady = true; });
  client.eval.mockResolvedValue([1, 100]);
});
afterEach(() => vi.useRealTimers());
describe('Redis quota adapter', () => {
  it('charges the trusted UUID through an atomic script and supports verification subquota', async () => {
    const quota = createAssistantQuota('redis://localhost');
    expect(await quota.consume(subject)).toEqual({ allowed: true, retryAfter: 100 });
    client.eval.mockResolvedValueOnce([0, 90]);
    expect(await quota.consume(subject, true)).toEqual({ allowed: false, retryAfter: 90 });
    expect(client.connect).toHaveBeenCalledTimes(1);
    expect(client.eval).toHaveBeenLastCalledWith(QUOTA_SCRIPT, { keys: [`ai:quota:${subject}`], arguments: ['1'] });
    expect(client.on).toHaveBeenCalledWith('error', expect.any(Function));
    client.on.mock.calls[0]![1](new Error('secret')); // Error events never escape/log credentials.
    quota.close(); expect(client.destroy).toHaveBeenCalledTimes(1);
  });
  it('rejects invalid subjects and malformed Redis responses', async () => {
    const quota = createAssistantQuota('redis://localhost');
    await expect(quota.consume('forged')).rejects.toThrow('Invalid quota subject');
    for (const value of [null, [], [2, 20], [1, 0], [1, 1.5]]) {
      client.eval.mockResolvedValueOnce(value);
      await expect(quota.consume(subject)).rejects.toThrow('Invalid quota response');
    }
  });
  it('bounds an unresponsive Redis and does not charge through memory fallback', async () => {
    vi.useFakeTimers();
    client.eval.mockImplementation(() => new Promise(() => {}));
    const quota = createAssistantQuota('redis://localhost');
    const rejected = expect(quota.consume(subject)).rejects.toThrow('Quota unavailable');
    await vi.advanceTimersByTimeAsync(1500); await rejected;
    expect(client.eval).toHaveBeenCalledTimes(1);
  });
  it('propagates connection failure, allows a later reconnect and closes only open sockets', async () => {
    const quota = createAssistantQuota('redis://localhost'); quota.close(); expect(client.destroy).not.toHaveBeenCalled();
    client.connect.mockRejectedValueOnce(new Error('offline'));
    await expect(quota.consume(subject)).rejects.toThrow('offline');
    await expect(quota.consume(subject)).resolves.toEqual({ allowed: true, retryAfter: 100 });
  });
});
