import pino, { type DestinationStream } from 'pino';

// Same JSON conventions as Clase 9. No request/response serializers: only
// explicitly selected fields reach stdout, never an Express object or error.
export function createAppLogger(destination?: DestinationStream) {
  const output = destination ?? pino.destination({ dest: 1, sync: false, minLength: 0, maxLength: 65_536 });
  if ('on' in output && typeof output.on === 'function') output.on('error', () => { /* A logging sink must not crash the API. */ });
  return pino({
    level: 'info',
    base: { service: 'api-gateway' },
    formatters: { level: (level) => ({ level }) },
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    redact: { paths: ['req', 'res', 'headers', 'body', 'authorization', 'password', 'token', 'email', 'url', 'err', 'stack'], remove: true },
  }, output);
}
