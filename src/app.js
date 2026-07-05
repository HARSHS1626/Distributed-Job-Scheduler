// Express application assembly (exported separately from server.js so tests
// can mount it without binding a port).
import express from 'express';
import path from 'node:path';
import { requireAuth } from './middleware/auth.js';
import { rateLimit } from './middleware/rateLimit.js';
import { errorHandler } from './middleware/errorHandler.js';
import { logger } from './utils/logger.js';
import authRoutes from './routes/auth.js';
import projectRoutes from './routes/projects.js';
import queueRoutes from './routes/queues.js';
import jobRoutes from './routes/jobs.js';
import systemRoutes from './routes/system.js';

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Request logging (structured, one line per request)
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path === '/health') return;
      logger.info('request', {
        method: req.method, path: req.path,
        status: res.statusCode, ms: Date.now() - start,
      });
    });
    next();
  });

  app.get('/health', (req, res) => res.json({ ok: true }));

  app.use('/api/auth', rateLimit({ max: 30 }), authRoutes);
  app.use('/api', requireAuth, rateLimit({ max: 600 }));
  app.use('/api', projectRoutes);
  app.use('/api/queues', queueRoutes);
  app.use('/api/jobs', jobRoutes);
  app.use('/api', systemRoutes);

  // Dashboard (static single page)
  app.use(express.static(path.resolve(import.meta.dirname, '../dashboard')));

  app.use((req, res) => res.status(404).json({
    error: { code: 'not_found', message: `no route: ${req.method} ${req.path}` },
  }));
  app.use(errorHandler);
  return app;
}
