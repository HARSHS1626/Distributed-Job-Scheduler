// Retry strategy math + the failure path (retry vs Dead Letter Queue).
//
//   fixed:        delay = base
//   linear:       delay = base * attempt
//   exponential:  delay = min(base * 2^(attempt-1), max)
//   jitter:       multiply by [0.5, 1.0) to prevent thundering herds
//
// The failure transition runs in one transaction so a job can never end up
// half-moved to the DLQ.

export function computeBackoffMs(policy, attempt) {
  const {
    strategy = 'exponential',
    base_delay_ms = 1000,
    max_delay_ms = 60000,
    jitter = true,
  } = policy || {};
  let delay;
  switch (strategy) {
    case 'fixed': delay = base_delay_ms; break;
    case 'linear': delay = base_delay_ms * attempt; break;
    default: delay = base_delay_ms * 2 ** (attempt - 1);
  }
  delay = Math.min(delay, max_delay_ms);
  if (jitter) delay = Math.round(delay * (0.5 + Math.random() * 0.5));
  return delay;
}

// Decide what happens after a failed attempt. `tx` is a client inside an open
// transaction. Returns 'retried' | 'dead'.
export async function handleFailure(tx, job, policy, errorMessage) {
  const maxAttempts = policy?.max_retries != null
    ? policy.max_retries + 1   // policy counts retries; job.attempts counts tries
    : job.max_attempts;

  if (job.attempts < maxAttempts) {
    const delay = computeBackoffMs(policy, job.attempts);
    await tx.query(
      `UPDATE jobs SET status = 'queued', run_at = now() + ($2 || ' milliseconds')::interval,
         last_error = $3, claimed_by = NULL, claimed_at = NULL
       WHERE id = $1`, [job.id, delay, errorMessage]);
    return { outcome: 'retried', delayMs: delay };
  }

  await tx.query(
    `UPDATE jobs SET status = 'dead', completed_at = now(), last_error = $2,
       claimed_by = NULL WHERE id = $1`, [job.id, errorMessage]);
  await tx.query(
    `INSERT INTO dead_letter_jobs (original_job_id, queue_id, job_type, payload,
       failure_reason, attempts_made)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [job.id, job.queue_id, job.type, job.payload, errorMessage, job.attempts]);
  return { outcome: 'dead' };
}
