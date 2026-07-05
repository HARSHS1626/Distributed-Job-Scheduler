# Design Decisions & Trade-offs

## PostgreSQL as the queue (not Redis / RabbitMQ / SQS)

The jobs table *is* the queue. Claiming is a single `UPDATE ... FROM (SELECT
... FOR UPDATE SKIP LOCKED)` statement.

**Why.** One source of truth. Job state, execution history, logs, and queue
config live in the same transactional store, so there is no broker-vs-database
consistency problem ("message acked but row not updated"). Everything survives a
restart, and the whole system is one dependency.

**Trade-off.** A dedicated broker sustains higher throughput. This design
comfortably handles thousands of jobs/second per node — far beyond this
assignment's needs — and if it ever became the bottleneck, the claim interface
is small enough to move behind a broker without touching business logic. For a
system where correctness and auditability matter more than raw throughput,
Postgres is the right call. It is also what several production libraries
(pg-boss, GoodJob, Solid Queue) do.

## `FOR UPDATE SKIP LOCKED` for atomic claiming

The core correctness guarantee. Concurrent workers each lock a different set of
rows and skip rows already locked by a peer, so no job is ever handed to two
workers and workers never block on each other.

Two subtleties the implementation gets right (see `worker/claimer.js`):

1. **Per-queue concurrency inside one claim.** A naive `active < max` filter
   evaluates against a snapshot that doesn't yet include the rows this same
   statement is about to claim, so a single worker could exceed the limit in one
   batch. A `row_number()` window per queue caps the batch correctly
   (`rn + active <= max_concurrency`).
2. **Guards repeated at the locking level.** Under `READ COMMITTED`, when the
   locking scan meets a row updated since the statement snapshot, Postgres
   re-checks only *that scan's* `WHERE` against the latest row version
   (EvalPlanQual). Conditions hidden inside a materialized CTE are not
   re-checked, so `status = 'queued'` and the pause/`run_at` guards are repeated
   at the `FOR UPDATE` level. Omitting them reopens a double-claim race — this
   was found by the concurrency test and fixed.

## Scheduler inside the API, with advisory-lock leadership

Promoting delayed jobs, materializing cron schedules, and reaping dead workers
run on a 1-second loop inside the API process. If the API is scaled to multiple
replicas, they all run the loop but only one holds `pg_try_advisory_lock`, so the
work happens exactly once. This adds distributed leader election with no
external coordinator (no ZooKeeper/etcd).

**Trade-off.** A dedicated scheduler process is cleaner separation, but for this
scope co-locating it avoids an extra deployable while staying correct under
replication.

## Retry accounting: `attempts` counts tries, not retries

`attempts` increments at claim time, so an interrupted attempt (worker crash)
still counts. Combined with the reaper preserving `attempts` on requeue, a
crash-looping job still reaches the DLQ instead of retrying forever. Backoff is
computed from the attempt number; jitter (multiply by [0.5, 1.0)) prevents
thundering-herd retries.

## One row per attempt in `job_executions`

Rather than mutating a single job row, each attempt writes its own execution
record (worker, status, duration, error). Full history and the per-job attempt
timeline in the dashboard come for free, and metrics like throughput and average
duration are simple aggregates.

## Dashboard: polling, not WebSockets

The dashboard polls every 2.5s. For an operational console this is simpler,
survives reconnects trivially, and the data is naturally a few seconds fresh.
WebSockets would cut latency but add server-side connection state for little
real benefit here.

## No ORM

Hand-written SQL keeps the interesting parts — the claim query, the concurrency
window, the partial indexes — explicit and reviewable, instead of hidden behind
an abstraction that often can't express `SKIP LOCKED` cleanly anyway.

## Security & multi-tenancy

Every request is authorized by walking the ownership chain
(user → org → project → queue → job) in SQL, so a user cannot see or touch
another tenant's resources; foreign resources return 404, not 403, so their
existence isn't leaked. Passwords are bcrypt-hashed; auth is stateless JWT.
