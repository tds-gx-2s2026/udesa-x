import type { Server } from 'node:http';
import type { Express } from 'express';
import type { GatewayConfig } from './config.js';

export function startServer(
  app: Express,
  config: Pick<GatewayConfig, 'port' | 'requestTimeoutMs'>,
  onListening: () => void,
): Server {
  const server = app.listen(config.port, onListening);
  server.requestTimeout = config.requestTimeoutMs;
  return server;
}
