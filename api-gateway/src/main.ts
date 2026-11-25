import { createAppLogger } from './observability/logger.js';
import { createApp, createUpgradeHandler } from './app.js';
import { loadConfig } from './config.js';
import { createTelemetry } from './observability/telemetry.js';
import { startServer } from './server.js';

const logger = createAppLogger();
const telemetry = createTelemetry();
const config = loadConfig();
const app = createApp(config, { telemetry });
const server = startServer(app, config, () => {
  logger.info({ port: config.port }, 'api-gateway listening');
});
server.on('upgrade', createUpgradeHandler(app));
process.once('SIGTERM', () => {
  app.emit('gateway:shutdown');
  const deadline = setTimeout(() => process.exit(0), 5000);
  deadline.unref();
  server.close(() => { void telemetry?.shutdown().finally(() => clearTimeout(deadline)); });
});
