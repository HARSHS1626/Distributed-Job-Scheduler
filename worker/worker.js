// Worker entry point. Run any number of copies (`npm run worker` in N
// terminals, or scale the container) — SKIP LOCKED claiming guarantees they
// never collide. This is the "distributed" part of the scheduler.
//
// Loop: poll -> claim up to (concurrency - active) jobs -> execute them
// concurrently (fire-and-track, not awaited serially) -> sleep if idle.
import os from 'node:os';
import { pool } from '../src/db.js';
import { config } from '../src/config.js';
import { logger } from '../src/utils/logger.js';
import { claimJobs } from './claimer.js';
import { executeJob } from './executor.js';
import { startHeartbeat } from './heartbeat.js';

const active = new Set(); // in-flight job promises
let running = true;
let workerId;

async function registerWorker() {
  const { rows: [w] } = await pool.query(
    `INSERT INTO workers (hostname, pid, max_concurrency)
     VALUES ($1, $2, $3) RETURNING id`,
    [os.hostname(), process.pid, config.worker.concurrency]);
  return w.id;
}

async function loop() {
  while (running) {
    const capacity = config.worker.concurrency - active.size;
    let claimed = [];
    if (capacity > 0) {
      try {
        claimed = await claimJobs(workerId, capacity);
      } catch (err) {
        logger.error('claim failed', { err: err.message });
      }
    }
    for (const job of claimed) {
      const task = executeJob(job, workerId)
        .catch(err => logger.error('executor crashed', { jobId: job.id, err: err.message }))
        .finally(() => active.delete(task));
      active.add(task);
    }
    if (!claimed.length) {
      await new Promise(r => setTimeout(r, config.worker.pollIntervalMs));
    }
  }
}

// Graceful shutdown: stop claiming, drain in-flight jobs (bounded), then
// requeue anything unfinished and mark ourselves offline.
async function shutdown(signal) {
  if (!running) return;
  running = false;
  logger.info('worker draining', { signal, inFlight: active.size });
  await pool.query(`UPDATE workers SET status = 'draining' WHERE id = $1`, [workerId]);

  const grace = new Promise(r => setTimeout(r, config.worker.shutdownGraceMs));
  await Promise.race([Promise.allSettled([...active]), grace]);

  // Anything still claimed/running by us goes back to the queue.
  const { rowCount } = await pool.query(
    `UPDATE jobs SET status = 'queued', claimed_by = NULL, claimed_at = NULL
     WHERE claimed_by = $1 AND status IN ('claimed', 'running')`, [workerId]);
  if (rowCount) logger.warn('requeued unfinished jobs on shutdown', { count: rowCount });

  await pool.query(`UPDATE workers SET status = 'offline' WHERE id = $1`, [workerId]);
  stopHeartbeat();
  await pool.end();
  logger.info('worker stopped', { workerId });
  process.exit(0);
}

workerId = await registerWorker();
const stopHeartbeat = startHeartbeat(workerId, () => active.size);
logger.info('worker online', {
  workerId, host: os.hostname(), pid: process.pid,
  concurrency: config.worker.concurrency,
});
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
loop();
