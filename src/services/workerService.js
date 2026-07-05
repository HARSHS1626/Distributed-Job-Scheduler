// Read-side worker info for the API/dashboard.
import { pool } from '../db.js';
import { config } from '../config.js';

export async function listWorkers() {
  const { rows } = await pool.query(
    `SELECT w.*,
       (SELECT count(*) FROM jobs j
        WHERE j.claimed_by = w.id AND j.status IN ('claimed','running'))::int AS active_jobs,
       extract(epoch FROM (now() - w.last_heartbeat_at)) * 1000 AS heartbeat_age_ms
     FROM workers w
     WHERE w.started_at > now() - interval '7 days'
     ORDER BY w.status, w.started_at DESC`);
  return rows.map(w => ({
    ...w,
    healthy: w.status === 'online' && w.heartbeat_age_ms < config.worker.staleAfterMs,
  }));
}

export async function metricsOverview() {
  const { rows: [totals] } = await pool.query(
    `SELECT
       count(*) FILTER (WHERE status IN ('queued','scheduled'))::int AS pending,
       count(*) FILTER (WHERE status IN ('claimed','running'))::int  AS active,
       count(*) FILTER (WHERE status = 'completed')::int             AS completed,
       count(*) FILTER (WHERE status = 'failed')::int                AS failed,
       count(*) FILTER (WHERE status = 'dead')::int                  AS dead
     FROM jobs`);
  const { rows: [rate] } = await pool.query(
    `SELECT
       count(*) FILTER (WHERE status = 'success' AND finished_at > now() - interval '1 minute')::int AS completed_last_min,
       count(*) FILTER (WHERE status IN ('failure','timeout') AND finished_at > now() - interval '1 minute')::int AS failed_last_min,
       coalesce(round(avg(duration_ms) FILTER (WHERE finished_at > now() - interval '5 minutes')), 0)::int AS avg_duration_ms
     FROM job_executions`);
  // Per-minute throughput for the last 15 minutes (chart data).
  const { rows: series } = await pool.query(
    `SELECT date_trunc('minute', finished_at) AS minute,
       count(*) FILTER (WHERE status = 'success')::int AS completed,
       count(*) FILTER (WHERE status IN ('failure','timeout'))::int AS failed
     FROM job_executions
     WHERE finished_at > now() - interval '15 minutes'
     GROUP BY 1 ORDER BY 1`);
  const { rows: [workers] } = await pool.query(
    `SELECT count(*) FILTER (WHERE status = 'online')::int AS online FROM workers`);
  return { totals, rate, series, workers };
}
