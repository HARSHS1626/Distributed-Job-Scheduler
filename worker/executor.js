// Executes one claimed job attempt end-to-end:
//   claimed -> running -> completed | (failed -> retry | DLQ)
// Records a job_executions row per attempt (full retry history) and streams
// handler output into job_logs.
import { pool, withTransaction } from '../src/db.js';
import { handlers } from './handlers/index.js';
import { handleFailure } from '../src/services/retryService.js';
import { logger } from '../src/utils/logger.js';

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(
      new Error(`timed out after ${ms}ms`), { isTimeout: true })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function executeJob(job, workerId) {
  const started = Date.now();

  // Mark running + open the execution record for this attempt.
  const { rows: [execution] } = await pool.query(
    `INSERT INTO job_executions (job_id, attempt_number, worker_id, status)
     VALUES ($1, $2, $3, 'running') RETURNING id`,
    [job.id, job.attempts, workerId]);
  await pool.query(
    `UPDATE jobs SET status = 'running', started_at = now() WHERE id = $1`, [job.id]);

  const log = (level, message) => pool.query(
    `INSERT INTO job_logs (job_id, execution_id, level, message) VALUES ($1, $2, $3, $4)`,
    [job.id, execution.id, level, String(message)]).catch(() => {});

  const handler = handlers[job.type];
  try {
    if (!handler) throw new Error(`unknown job type: ${job.type}`);
    const result = await withTimeout(
      handler(job.payload, log, { attempt: job.attempts, jobId: job.id }),
      job.timeout_ms,
    );
    const durationMs = Date.now() - started;
    await pool.query(
      `UPDATE jobs SET status = 'completed', completed_at = now() WHERE id = $1`, [job.id]);
    await pool.query(
      `UPDATE job_executions SET status = 'success', finished_at = now(), duration_ms = $2
       WHERE id = $1`, [execution.id, durationMs]);
    await log('info', `completed in ${durationMs}ms` +
      (result !== undefined ? ` — result: ${JSON.stringify(result)}` : ''));
    logger.info('job completed', { jobId: job.id, type: job.type, ms: durationMs });
  } catch (err) {
    const durationMs = Date.now() - started;
    const status = err.isTimeout ? 'timeout' : 'failure';

    // Close the execution record, then run the retry-or-DLQ decision in a
    // single transaction so the state transition is atomic.
    await pool.query(
      `UPDATE job_executions SET status = $2, finished_at = now(), duration_ms = $3, error = $4
       WHERE id = $1`, [execution.id, status, durationMs, err.message]);

    const { rows: [policy] } = await pool.query(
      `SELECT rp.* FROM retry_policies rp
       JOIN queues q ON q.retry_policy_id = rp.id WHERE q.id = $1`, [job.queue_id]);

    const decision = await withTransaction(tx => handleFailure(tx, job, policy, err.message));
    if (decision.outcome === 'retried') {
      await log('warn', `attempt ${job.attempts} failed: ${err.message} — retrying in ${decision.delayMs}ms`);
    } else {
      await log('error', `attempt ${job.attempts} failed: ${err.message} — moved to dead letter queue`);
    }
    logger.warn('job attempt failed', {
      jobId: job.id, type: job.type, attempt: job.attempts, outcome: decision.outcome,
    });
  }
}
