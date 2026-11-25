import { createClient } from '@redis/client';

export interface AssistantQuota {
  consume(subject: string, verification?: boolean): Promise<{ allowed: boolean; retryAfter: number }>;
  close(): void;
}
// Redis TIME makes all replicas use the same UTC calendar day. Both budgets
// are checked/charged atomically; a rejected request consumes neither budget.
export const QUOTA_SCRIPT = `
local now = tonumber(redis.call('TIME')[1])
local reset = (math.floor(now / 86400) + 1) * 86400
local key = KEYS[1] .. ':' .. math.floor(now / 86400)
local total = tonumber(redis.call('HGET', key, 'total') or '0')
local verify = tonumber(redis.call('HGET', key, 'verify') or '0')
if total >= 20 or (ARGV[1] == '1' and verify >= 10) then
  return {0, reset - now}
end
redis.call('HINCRBY', key, 'total', 1)
if ARGV[1] == '1' then redis.call('HINCRBY', key, 'verify', 1) end
redis.call('EXPIREAT', key, reset)
return {1, reset - now}
`;
export function createAssistantQuota(url: string): AssistantQuota {
  const client = createClient({ url, disableOfflineQueue: true, commandsQueueMaxLength: 50,
    socket: { connectTimeout: 1000, reconnectStrategy: false } });
  // Never log connection errors: they can contain the URL/password.
  client.on('error', () => {});
  let connecting: Promise<unknown> | undefined;
  return {
    async consume(subject, verification = false) {
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(subject)) throw new Error('Invalid quota subject');
      let timer: ReturnType<typeof setTimeout> | undefined;
      const operation = async () => {
        if (!client.isReady) {
          connecting ??= client.connect().finally(() => { connecting = undefined; });
          await connecting;
        }
        const value = await client.eval(QUOTA_SCRIPT, { keys: [`ai:quota:${subject.toLowerCase()}`], arguments: [verification ? '1' : '0'] });
        if (!Array.isArray(value) || value.length !== 2 || ![0, 1].includes(Number(value[0])) || !Number.isSafeInteger(Number(value[1])) || Number(value[1]) < 1) throw new Error('Invalid quota response');
        return { allowed: Number(value[0]) === 1, retryAfter: Number(value[1]) };
      };
      try {
        return await Promise.race([operation(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Quota unavailable')), 1500); })]);
      } finally { clearTimeout(timer); }
    },
    close() { if (client.isOpen) client.destroy(); },
  };
}
