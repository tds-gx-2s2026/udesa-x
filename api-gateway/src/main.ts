import { createAppLogger } from './observability/logger.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

import { createTelemetry } from './observability/telemetry.js';

const logger = createAppLogger();
const telemetry = createTelemetry();
const config = loadConfig();
const app = createApp(config, { telemetry });

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, 'api-gateway listening');
});

process.once('SIGTERM', () => {
  const deadline = setTimeout(() => process.exit(0), 5000);
  deadline.unref();
  server.close(() => { void telemetry?.shutdown().finally(() => clearTimeout(deadline)); });
});
