import { createApp } from './app.js';
import { config } from './config/index.js';
import { startDbMonitor, stopDbMonitor } from './db.js';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`API listening on ${config.port}`);
});

void startDbMonitor();

async function shutdown() {
  await new Promise((resolve) => server.close(resolve));
  await stopDbMonitor();
}

process.once('SIGINT', () => { void shutdown().finally(() => process.exit(0)); });
process.once('SIGTERM', () => { void shutdown().finally(() => process.exit(0)); });
