import { createApp } from './app.js';
import { config } from './config.js';
import { logger } from './utils/logger.js';
import { startScheduler, stopScheduler } from './services/schedulerService.js';
import { pool } from './db.js';

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info('api listening', { port: config.port });
});

startScheduler();

// Graceful shutdown: stop accepting connections, stop the scheduler, drain pool.
async function shutdown(signal) {
  logger.info('shutting down', { signal });
  stopScheduler();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
