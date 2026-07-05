# Architecture

![architecture](architecture.png)

## Components

**REST API (Express).** Authentication, org/project/queue CRUD, job submission
(all five kinds), and read endpoints for the dashboard. Thin routes → validation
(zod) → service layer (all business logic, unit-testable without HTTP) → a
shared `pg` connection pool. A uniform error envelope and structured JSON logging
run as middleware.

**Scheduler loop.** Runs inside the API on a 1-second tick, guarded by a Postgres
advisory lock so exactly one replica is the leader. Each tick it (1) promotes
`scheduled` jobs whose `run_at` has arrived, (2) materializes due cron schedules
into concrete job rows, and (3) reaps workers that missed their heartbeat,
requeuing their in-flight jobs.

**Workers.** Stateless processes; run as many as you like. Each registers itself,
heartbeats every 5s, and loops: claim up to (capacity) jobs, execute them
concurrently, sleep when idle. Execution records a per-attempt row, enforces a
per-job timeout, streams logs, and on failure runs the retry-or-DLQ decision in a
single transaction. `SIGTERM`/`SIGINT` triggers graceful drain: stop claiming,
finish in-flight work within a grace window, requeue the rest, go offline.

**PostgreSQL.** The single source of truth *and* the queue. Holds jobs, the
recurring-schedule definitions, per-attempt executions, logs, workers/heartbeats,
and the dead-letter queue.

**Dashboard.** A dependency-free static page (served by the API) that polls the
REST endpoints every 2.5s.

## Request-to-execution flow

1. Client `POST`s a job; the API inserts a row (`queued`, or `scheduled` if
   delayed / future-dated) and returns it.
2. On the next poll a worker atomically claims it (`claimed`, `attempts++`).
3. The worker runs the handler (`running`), then marks `completed`, or on
   failure either requeues it with backoff or moves it to the DLQ.
4. The dashboard reflects each transition within a couple of seconds.

## Concurrency model

Atomic claiming (`FOR UPDATE SKIP LOCKED`) is the backbone: workers scale
horizontally with no coordination because the database arbitrates every claim.
Per-queue `max_concurrency` is enforced inside the claim query; queue and job
priority plus `run_at` set dispatch order. See
[design-decisions.md](design-decisions.md) for the subtle correctness points.

## Failure handling

Crashed worker → missed heartbeats → reaper marks it offline and requeues its
jobs (attempts preserved, so retries stay bounded). Handler error → retry with
backoff until the policy is exhausted, then DLQ. Timeout → treated as a failure
via the same path. Duplicate submission → idempotency key returns 409.
