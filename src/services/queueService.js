import { pool } from '../db.js';
import { assertProjectAccess, assertQueueAccess } from './projectService.js';

export async function createQueue(userId, projectId, data) {
  await assertProjectAccess(userId, projectId);
  let retryPolicyId = null;
  if (data.retry_policy) {
    const rp = data.retry_policy;
    const { rows: [policy] } = await pool.query(
      `INSERT INTO retry_policies (name, strategy, base_delay_ms, max_delay_ms, max_retries, jitter)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [rp.name || `${data.name}-policy`, rp.strategy, rp.base_delay_ms,
       rp.max_delay_ms, rp.max_retries, rp.jitter ?? true]);
    retryPolicyId = policy.id;
  }
  const { rows: [q] } = await pool.query(
    `INSERT INTO queues (project_id, name, priority, max_concurrency, retry_policy_id)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [projectId, data.name, data.priority ?? 0, data.max_concurrency ?? 10, retryPolicyId]);
  return q;
}

export async function listQueues(userId, projectId) {
  await assertProjectAccess(userId, projectId);
  const { rows } = await pool.query(
    `SELECT q.*, rp.strategy AS retry_strategy, rp.max_retries,
       count(j.id) FILTER (WHERE j.status IN ('queued','scheduled'))::int AS pending,
       count(j.id) FILTER (WHERE j.status IN ('claimed','running'))::int  AS active,
       count(j.id) FILTER (WHERE j.status = 'completed')::int             AS completed,
       count(j.id) FILTER (WHERE j.status = 'dead')::int                  AS dead
     FROM queues q
     LEFT JOIN retry_policies rp ON rp.id = q.retry_policy_id
     LEFT JOIN jobs j ON j.queue_id = q.id
     WHERE q.project_id = $1
     GROUP BY q.id, rp.strategy, rp.max_retries
     ORDER BY q.priority DESC, q.created_at`, [projectId]);
  return rows;
}

export async function updateQueue(userId, queueId, patch) {
  await assertQueueAccess(userId, queueId);
  const fields = [];
  const values = [];
  for (const key of ['name', 'priority', 'max_concurrency', 'is_paused']) {
    if (patch[key] !== undefined) {
      values.push(patch[key]);
      fields.push(`${key} = $${values.length}`);
    }
  }
  if (!fields.length) return assertQueueAccess(userId, queueId);
  values.push(queueId);
  const { rows: [q] } = await pool.query(
    `UPDATE queues SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING *`, values);
  return q;
}

export async function setPaused(userId, queueId, paused) {
  await assertQueueAccess(userId, queueId);
  const { rows: [q] } = await pool.query(
    `UPDATE queues SET is_paused = $1 WHERE id = $2 RETURNING *`, [paused, queueId]);
  return q;
}

export async function deleteQueue(userId, queueId) {
  await assertQueueAccess(userId, queueId);
  await pool.query(`DELETE FROM queues WHERE id = $1`, [queueId]); // cascades to jobs
}

export async function queueStats(userId, queueId) {
  await assertQueueAccess(userId, queueId);
  const { rows: [stats] } = await pool.query(
    `SELECT
       count(*) FILTER (WHERE status IN ('queued','scheduled'))::int AS pending,
       count(*) FILTER (WHERE status IN ('claimed','running'))::int  AS active,
       count(*) FILTER (WHERE status = 'completed')::int             AS completed,
       count(*) FILTER (WHERE status = 'failed')::int                AS failed,
       count(*) FILTER (WHERE status = 'dead')::int                  AS dead
     FROM jobs WHERE queue_id = $1`, [queueId]);
  const { rows: [perf] } = await pool.query(
    `SELECT coalesce(round(avg(duration_ms)), 0)::int AS avg_duration_ms,
            count(*) FILTER (WHERE finished_at > now() - interval '1 minute')::int AS throughput_per_min
     FROM job_executions e JOIN jobs j ON j.id = e.job_id
     WHERE j.queue_id = $1 AND e.status = 'success'`, [queueId]);
  return { ...stats, ...perf };
}
