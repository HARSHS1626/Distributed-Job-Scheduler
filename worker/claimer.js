// Atomic job claiming — the core concurrency guarantee of the system.
//
// FOR UPDATE SKIP LOCKED is the canonical Postgres job-queue pattern (used by
// pg-boss, Solid Queue, GoodJob). Rows locked by another worker's in-flight
// claim are silently skipped instead of blocked on, so:
//   * two workers can never claim the same job (row lock = mutual exclusion)
//   * workers rarely wait on each other (SKIP LOCKED = no lock contention)
//
// The CTE + UPDATE is a single statement, therefore a single implicit
// transaction: there is no window where a job is "selected but not claimed".
//
// Per-queue max_concurrency needs two mechanisms:
//   1. WITHIN one claim: a row_number() window per queue caps how many jobs
//      a single batch may take (rn + currently_active <= max_concurrency).
//      A plain "active < max" filter is NOT enough — it evaluates against a
//      snapshot where the batch's own claims don't exist yet, so one worker
//      asking for 10 jobs from a cap-3 queue would get all 10.
//   2. ACROSS workers: FOR UPDATE OF j, q also locks the queue row, so two
//      workers cannot run the admission check for the same queue at the same
//      instant; the loser SKIPs that queue and retries next poll.
// Residual race under READ COMMITTED (statement snapshots) is bounded to one
// poll interval and self-corrects; see docs/design-decisions.md.
import { pool } from '../src/db.js';

const CLAIM_SQL = `
  WITH ranked AS (
    SELECT j.id AS job_id,
           j.queue_id,
           row_number() OVER (PARTITION BY j.queue_id
                              ORDER BY j.priority DESC, j.run_at ASC) AS rn,
           q.priority AS q_priority,
           j.priority AS j_priority,
           j.run_at
    FROM jobs j
    JOIN queues q ON q.id = j.queue_id
    WHERE j.status = 'queued'
      AND j.run_at <= now()
      AND q.is_paused = false
  ),
  candidate AS (
    SELECT j.id
    FROM jobs j
    JOIN queues q ON q.id = j.queue_id
    JOIN ranked r ON r.job_id = j.id
    -- The guards are REPEATED here (not only in the ranked CTE) deliberately:
    -- under READ COMMITTED, when this level locks a row that changed since
    -- the statement snapshot, Postgres re-evaluates only THIS level's WHERE
    -- on the latest row version (EvalPlanQual). Conditions hidden inside the
    -- materialized CTE are not rechecked — leaving them out re-opens the
    -- double-claim race this query exists to prevent.
    WHERE j.status = 'queued'
      AND j.run_at <= now()
      AND q.is_paused = false
      AND r.rn + (
        SELECT count(*) FROM jobs active
        WHERE active.queue_id = j.queue_id
          AND active.status IN ('claimed', 'running')
      ) <= q.max_concurrency
    ORDER BY r.q_priority DESC, r.j_priority DESC, r.run_at ASC
    LIMIT $1
    FOR UPDATE OF j, q SKIP LOCKED
  )
  UPDATE jobs
  SET status = 'claimed',
      claimed_by = $2,
      claimed_at = now(),
      attempts = attempts + 1
  FROM candidate
  WHERE jobs.id = candidate.id
  RETURNING jobs.*`;

export async function claimJobs(workerId, limit) {
  if (limit <= 0) return [];
  const { rows } = await pool.query(CLAIM_SQL, [limit, workerId]);
  return rows;
}
