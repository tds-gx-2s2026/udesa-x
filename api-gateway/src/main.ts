import { createApp, createUpgradeHandler } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = createApp(config);

const server = app.listen(config.port, () => {
  console.log(`api-gateway listening on port ${config.port}`);
});
server.on('upgrade', createUpgradeHandler(app));
