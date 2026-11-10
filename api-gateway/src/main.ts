import { createApp } from './app.js';
import { loadConfig } from './config.js';

import { createTelemetry } from './observability/telemetry.js';

const telemetry = createTelemetry();
const config = loadConfig();
const app = createApp(config, { telemetry });

const server = app.listen(config.port, () => {
  console.log(`api-gateway listening on port ${config.port}`);
});

process.once('SIGTERM', () => {
  const deadline = setTimeout(() => process.exit(0), 5000);
  deadline.unref();
  server.close(() => { void telemetry?.shutdown().finally(() => clearTimeout(deadline)); });
});
