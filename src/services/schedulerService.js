// The scheduler loop. Runs inside the API process, but guarded by a Postgres
// advisory lock so that if multiple API replicas run, exactly one does this
// work (distributed locking — no external coordinator needed).
//
// Each tick, the leader:
//   1. Promotes scheduled jobs whose run_at has arrived  -> status 'queued'
//   2. Materializes due cron schedules into concrete job rows
//   3. Reaps stale workers (missed heartbeats) and requeues their jobs
import { pool } from '../db.js';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { nextCronRun } from '../utils/cron.js';

let timer = null;
let lockClient = null; // dedicated session — advisory locks are session-scoped

async function acquireLeadership() {
  if (!lockClient) {
    lockClient = await pool.connect();
    lockClient.on('error', () => { lockClient = null; });
  }
  const { rows: [{ pg_try_advisory_lock: isLeader }] } = await lockClient.query(
    'SELECT pg_try_advisory_lock($1)', [config.scheduler.advisoryLockKey]);
  return isLeader;
}

async function promoteScheduledJobs() {
  const { rowCount } = await pool.query(
    `UPDATE jobs SET status = 'queued'
     WHERE status = 'scheduled' AND run_at <= now()`);
  if (rowCount) logger.info('promoted scheduled jobs', { count: rowCount });
}

async function materializeCronJobs() {
  // FOR UPDATE SKIP LOCKED here too: belt-and-braces if two schedulers ever
  // run concurrently during a leadership handover.
  const { rows: due } = await pool.query(
    `SELECT * FROM scheduled_jobs
     WHERE is_active AND next_run_at <= now()
     FOR UPDATE SKIP LOCKED`);
  for (const s of due) {
    const next = nextCronRun(s.cron_expression, s.timezone);
    await pool.query(
      `WITH created AS (
         INSERT INTO jobs (queue_id, type, payload, status, run_at, max_attempts)
         VALUES ($1, $2, $3, 'queued', now(), $4)
       )
       UPDATE scheduled_jobs
       SET last_enqueued_at = now(), next_run_at = $5, is_active = ($5 IS NOT NULL)
       WHERE id = $6`,
      [s.queue_id, s.job_type, s.job_payload, s.max_attempts, next, s.id]);
    logger.info('cron job materialized', { schedule: s.name, next });
  }
}

async function reapStaleWorkers() {
  const staleMs = config.worker.staleAfterMs;
  // Mark workers offline if their heartbeat is too old...
  const { rows: dead } = await pool.query(
    `UPDATE workers SET status = 'offline'
     WHERE status IN ('online', 'draining')
       AND last_heartbeat_at < now() - ($1 || ' milliseconds')::interval
     RETURNING id, hostname`, [staleMs]);
  if (!dead.length) return;
  // ...and requeue anything they had claimed or were running. attempts stays
  // as-is: the interrupted attempt counts, so a crash-looping job still
  // reaches the DLQ instead of retrying forever.
  const ids = dead.map(w => w.id);
  const { rowCount } = await pool.query(
    `UPDATE jobs SET status = 'queued', claimed_by = NULL, claimed_at = NULL,
       last_error = 'worker died mid-execution (heartbeat timeout)'
     WHERE claimed_by = ANY($1) AND status IN ('claimed', 'running')`, [ids]);
  logger.warn('reaped stale workers', { workers: dead.map(w => w.hostname), requeuedJobs: rowCount });
}

async function tick() {
  try {
    if (!(await acquireLeadership())) return; // another replica is the leader
    await promoteScheduledJobs();
    await materializeCronJobs();
    await reapStaleWorkers();
  } catch (err) {
    logger.error('scheduler tick failed', { err: err.message });
  }
}

export function startScheduler() {
  timer = setInterval(tick, config.scheduler.tickIntervalMs);
  logger.info('scheduler loop started', { intervalMs: config.scheduler.tickIntervalMs });
}

export function stopScheduler() {
  if (timer) clearInterval(timer);
  if (lockClient) lockClient.release();
}
