import { logger } from '../utils/logger.js';

// Uniform error envelope: { error: { code, message, details? } }
// Unexpected errors are logged with a stack but never leaked to clients.
export function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err.status) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, details: err.details },
    });
  }
  // Postgres unique violation -> 409 (e.g. duplicate email, duplicate queue name)
  if (err.code === '23505') {
    return res.status(409).json({
      error: { code: 'conflict', message: 'resource already exists' },
    });
  }
  logger.error('unhandled error', { err: err.message, stack: err.stack, path: req.path });
  res.status(500).json({ error: { code: 'internal', message: 'internal server error' } });
}
