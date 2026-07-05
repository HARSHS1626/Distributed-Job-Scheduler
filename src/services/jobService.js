import { pool, withTransaction } from '../db.js';
import { assertQueueAccess } from './projectService.js';
import { notFound, badRequest, conflict } from '../utils/errors.js';
import { parsePage, envelope } from '../utils/pagination.js';
import { nextCronRun } from '../utils/cron.js';

// ---------------------------------------------------------------------------
// Job creation. One endpoint, four shapes:
//   immediate: {}                     -> status queued,   run_at = now()
//   delayed:   { delay_ms }           -> status scheduled, run_at = now()+delay
//   scheduled: { run_at }             -> status scheduled, run_at as given
//   (recurring/cron lives in scheduled_jobs — see createSchedule below)
// ---------------------------------------------------------------------------

function jobRow(queue, j) {
  let runAt = new Date();
  let status = 'queued';
  if (j.delay_ms) {
    runAt = new Date(Date.now() + j.delay_ms);
    status = 'scheduled';
  } else if (j.run_at) {
    runAt = new Date(j.run_at);
    if (Number.isNaN(runAt.getTime())) throw badRequest('run_at is not a valid timestamp');
    if (runAt > new Date()) status = 'scheduled';
  }
  return [
    queue.id, j.type, j.payload ?? {}, status, j.priority ?? 0, runAt,
    j.max_attempts ?? 3, j.timeout_ms ?? 30000, j.idempotency_key ?? null,
  ];
}

const INSERT_JOB = `
  INSERT INTO jobs (queue_id, type, payload, status, priority, run_at,
                    max_attempts, timeout_ms, idempotency_key)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
  ON CONFLICT (queue_id, idempotency_key) WHERE idempotency_key IS NOT NULL
  DO NOTHING
  RETURNING *`;

export async function createJob(userId, queueId, body) {
  const queue = await assertQueueAccess(userId, queueId);
  const { rows: [job] } = await pool.query(INSERT_JOB, jobRow(queue, body));
  // ON CONFLICT DO NOTHING returns no row when the idempotency key already
  // exists — surface that as a 409 with the existing job for true idempotency.
  if (!job) {
    const { rows: [existing] } = await pool.query(
      `SELECT * FROM jobs WHERE queue_id = $1 AND idempotency_key = $2`,
      [queueId, body.idempotency_key]);
    throw conflict(`job with idempotency_key already exists (id: ${existing.id})`);
  }
  return job;
}

// Batch creation is a single transaction: all jobs land or none do.
export async function createBatch(userId, queueId, jobs) {
  const queue = await assertQueueAccess(userId, queueId);
  return withTransaction(async (tx) => {
    const created = [];
    for (const j of jobs) {
      const { rows: [job] } = await tx.query(INSERT_JOB, jobRow(queue, j));
      if (job) created.push(job);
    }
    return created;
  });
}

// Recurring (cron) definition. The scheduler loop materializes actual jobs.
export async function createSchedule(userId, queueId, body) {
  await assertQueueAccess(userId, queueId);
  const next = nextCronRun(body.cron, body.timezone);
  if (!next) throw badRequest('invalid cron expression');
  const { rows: [s] } = await pool.query(
    `INSERT INTO scheduled_jobs (queue_id, name, cron_expression, timezone,
       job_type, job_payload, max_attempts, next_run_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [queueId, body.name, body.cron, body.timezone ?? 'UTC',
     body.type, body.payload ?? {}, body.max_attempts ?? 3, next]);
  return s;
}

export async function listSchedules(userId, queueId) {
  await assertQueueAccess(userId, queueId);
  const { rows } = await pool.query(
    `SELECT * FROM scheduled_jobs WHERE queue_id = $1 ORDER BY created_at`, [queueId]);
  return rows;
}

export async function toggleSchedule(userId, scheduleId, active) {
  const { rows: [s] } = await pool.query(
    `UPDATE scheduled_jobs SET is_active = $2
     WHERE id = $1 AND queue_id IN (
       SELECT q.id FROM queues q
       JOIN projects p ON p.id = q.project_id
       JOIN organization_members m ON m.org_id = p.org_id AND m.user_id = $3
     ) RETURNING *`, [scheduleId, active, userId]);
  if (!s) throw notFound('schedule');
  return s;
}

// ---------------------------------------------------------------------------
// Listing / inspection
// ---------------------------------------------------------------------------

export async function listJobs(userId, query) {
  const { page, limit, offset } = parsePage(query);
  const where = [`m.user_id = $1`];
  const values = [userId];
  const add = (clause, value) => { values.push(value); where.push(clause.replace('?', `$${values.length}`)); };

  if (query.status) add(`j.status = ?`, query.status);
  if (query.queue_id) add(`j.queue_id = ?`, query.queue_id);
  if (query.type) add(`j.type = ?`, query.type);

  const sort = query.sort === 'run_at' ? 'j.run_at' : 'j.created_at';
  const base = `
    FROM jobs j
    JOIN queues q ON q.id = j.queue_id
    JOIN projects p ON p.id = q.project_id
    JOIN organization_members m ON m.org_id = p.org_id
    WHERE ${where.join(' AND ')}`;

  const { rows: [{ count }] } = await pool.query(`SELECT count(*) ${base}`, values);
  const { rows } = await pool.query(
    `SELECT j.*, q.name AS queue_name ${base}
     ORDER BY ${sort} DESC LIMIT ${limit} OFFSET ${offset}`, values);
  return envelope(rows, page, limit, count);
}

export async function getJob(userId, jobId) {
  const { rows: [job] } = await pool.query(
    `SELECT j.*, q.name AS queue_name FROM jobs j
     JOIN queues q ON q.id = j.queue_id
     JOIN projects p ON p.id = q.project_id
     JOIN organization_members m ON m.org_id = p.org_id AND m.user_id = $1
     WHERE j.id = $2`, [userId, jobId]);
  if (!job) throw notFound('job');
  const { rows: executions } = await pool.query(
    `SELECT e.*, w.hostname FROM job_executions e
     LEFT JOIN workers w ON w.id = e.worker_id
     WHERE e.job_id = $1 ORDER BY e.attempt_number`, [jobId]);
  const { rows: logs } = await pool.query(
    `SELECT level, message, created_at FROM job_logs
     WHERE job_id = $1 ORDER BY created_at LIMIT 500`, [jobId]);
  return { ...job, executions, logs };
}

// ---------------------------------------------------------------------------
// Actions: retry, cancel, DLQ replay
// ---------------------------------------------------------------------------

export async function retryJob(userId, jobId) {
  await getJob(userId, jobId); // authz + existence
  const { rows: [job] } = await pool.query(
    `UPDATE jobs SET status = 'queued', run_at = now(), last_error = NULL,
       claimed_by = NULL, claimed_at = NULL
     WHERE id = $1 AND status IN ('failed', 'dead', 'cancelled')
     RETURNING *`, [jobId]);
  if (!job) throw badRequest('only failed, dead, or cancelled jobs can be retried');
  return job;
}

export async function cancelJob(userId, jobId) {
  await getJob(userId, jobId);
  const { rows: [job] } = await pool.query(
    `UPDATE jobs SET status = 'cancelled', completed_at = now()
     WHERE id = $1 AND status IN ('queued', 'scheduled')
     RETURNING *`, [jobId]);
  if (!job) throw badRequest('only queued or scheduled jobs can be cancelled');
  return job;
}

export async function listDlq(userId, query) {
  const { page, limit, offset } = parsePage(query);
  const values = [userId];
  let filter = '';
  if (query.queue_id) { values.push(query.queue_id); filter = `AND d.queue_id = $2`; }
  const base = `
    FROM dead_letter_jobs d
    JOIN queues q ON q.id = d.queue_id
    JOIN projects p ON p.id = q.project_id
    JOIN organization_members m ON m.org_id = p.org_id
    WHERE m.user_id = $1 ${filter}`;
  const { rows: [{ count }] } = await pool.query(`SELECT count(*) ${base}`, values);
  const { rows } = await pool.query(
    `SELECT d.*, q.name AS queue_name ${base}
     ORDER BY d.moved_at DESC LIMIT ${limit} OFFSET ${offset}`, values);
  return envelope(rows, page, limit, count);
}

// Replaying a DLQ entry creates a fresh job (attempts reset to 0) and stamps
// the entry as replayed — the audit trail is preserved.
export async function replayDlq(userId, dlqId) {
  return withTransaction(async (tx) => {
    const { rows: [entry] } = await tx.query(
      `SELECT d.* FROM dead_letter_jobs d
       JOIN queues q ON q.id = d.queue_id
       JOIN projects p ON p.id = q.project_id
       JOIN organization_members m ON m.org_id = p.org_id AND m.user_id = $1
       WHERE d.id = $2 FOR UPDATE`, [userId, dlqId]);
    if (!entry) throw notFound('dead letter entry');
    if (entry.replayed_at) throw badRequest('entry already replayed');
    const { rows: [job] } = await tx.query(
      `INSERT INTO jobs (queue_id, type, payload, status, run_at)
       VALUES ($1, $2, $3, 'queued', now()) RETURNING *`,
      [entry.queue_id, entry.job_type, entry.payload]);
    await tx.query(
      `UPDATE dead_letter_jobs SET replayed_at = now() WHERE id = $1`, [dlqId]);
    return job;
  });
}
