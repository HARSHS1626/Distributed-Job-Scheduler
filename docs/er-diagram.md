# Data Model

![ER diagram](er.png)

Third-normal-form relational design; `jsonb` is used only for genuinely
schema-less fields (job payloads, cron templates).

## Entities

- **users / organizations / organization_members** — auth and multi-tenancy.
  Membership is a junction table with a role, so a user can belong to many orgs.
- **projects** — belong to an org; carry an `api_key` for programmatic
  submission.
- **retry_policies** — strategy (fixed/linear/exponential), base/max delay, max
  retries, jitter. Referenced by queues.
- **queues** — priority, `max_concurrency`, `is_paused`, and a retry policy.
  Unique per `(project, name)`.
- **jobs** — the heart. Type, `jsonb` payload, status, priority, `run_at`,
  `attempts`/`max_attempts`, timeout, optional `idempotency_key`, and claim
  bookkeeping (`claimed_by`, timestamps, `last_error`).
- **scheduled_jobs** — recurring (cron) definitions; each tick materializes a
  row in `jobs`.
- **job_executions** — one row per attempt (worker, status, duration, error) =
  full retry history.
- **job_logs** — per-job / per-execution log lines shown in the dashboard.
- **workers / worker_heartbeats** — worker registry and append-only liveness
  signal.
- **dead_letter_jobs** — audit record for jobs that exhausted retries;
  `original_job_id` is `ON DELETE SET NULL` so the record outlives the job.

## Indexing strategy

The hot path is job claiming, so the key index is **partial**:

```sql
CREATE INDEX idx_jobs_claimable ON jobs (queue_id, priority DESC, run_at)
  WHERE status IN ('queued', 'scheduled');
```

Because completed/dead jobs (the bulk over time) are excluded, the index stays
small and the claim query touches only live work. Supporting partial indexes
cover active-job counting (`WHERE status IN ('claimed','running')`) and online
workers. Append-heavy tables (executions, logs, heartbeats) use `BIGSERIAL` keys
for index locality; distributed-safe entities (jobs, workers) use UUIDs.

## Integrity

Deleting a project cascades to its queues → jobs → executions/logs. Status is a
`CHECK` constraint, so the state machine is enforced at the database level.
Idempotency is a partial unique index on `(queue_id, idempotency_key)`.
