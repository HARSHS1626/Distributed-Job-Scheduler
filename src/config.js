// Centralized configuration. Every tunable comes from the environment with a
// sane local default, so `docker compose up` works with zero setup.
export const config = {
  databaseUrl: process.env.DATABASE_URL
    || 'postgres://scheduler:scheduler@localhost:5432/scheduler',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-do-not-use-in-prod',
  port: Number(process.env.PORT || 3000),
  worker: {
    concurrency: Number(process.env.WORKER_CONCURRENCY || 5),
    pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS || 1000),
    heartbeatIntervalMs: Number(process.env.HEARTBEAT_INTERVAL_MS || 5000),
    staleAfterMs: Number(process.env.WORKER_STALE_AFTER_MS || 30000),
    shutdownGraceMs: Number(process.env.SHUTDOWN_GRACE_MS || 30000),
  },
  scheduler: {
    tickIntervalMs: Number(process.env.SCHEDULER_TICK_MS || 1000),
    advisoryLockKey: 872634, // arbitrary app-wide constant for pg_try_advisory_lock
  },
};
