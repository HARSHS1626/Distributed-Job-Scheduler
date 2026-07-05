# Conveyor — Distributed Job Scheduler

A production-inspired distributed job scheduler and background worker system.
Jobs are submitted over a REST API into priority queues, claimed atomically by
horizontally-scalable workers, executed with retries and exponential backoff,
and surfaced live in a web dashboard. PostgreSQL is the single source of truth
and the queue itself — no external broker.

## Highlights

- **Atomic job claiming** with `FOR UPDATE SKIP LOCKED` — two workers can never
  run the same job, proven by concurrency tests (1 job / 10 workers → exactly
  one claim; 100 jobs / 5 workers → zero duplicates).
- **Five job kinds**: immediate, delayed, scheduled (run-at), recurring (cron),
  and transactional batches.
- **Full retry lifecycle**: fixed / linear / exponential backoff with jitter,
  a per-attempt execution history, and a Dead Letter Queue with one-click replay.
- **Reliability**: worker heartbeats, a scheduler that reaps dead workers and
  requeues their in-flight jobs, per-queue concurrency limits and pause/resume,
  idempotency keys, and graceful shutdown that drains in-flight work.
- **Distributed by design**: workers are stateless (scale by running more), and
  the scheduler loop elects a single leader via a Postgres advisory lock.
- **Live dashboard**: throughput chart, queues, a filterable job explorer with a
  per-job drawer (attempt timeline + logs), worker health, and the DLQ.

## Quick start (Docker)

```bash
docker compose up --build
```

This starts Postgres, runs migrations, launches the API (with the scheduler
loop), and starts **two** workers. Open the dashboard at
**http://localhost:3000** and register an account.

## Quick start (local)

```bash
# Postgres must be running and reachable via DATABASE_URL
cp .env.example .env
npm install
npm run migrate
npm start                       # API + scheduler on :3000
npm run worker                  # in another terminal (run several!)
```

## Try it

Register in the dashboard, create a project and a queue, then submit a job that
fails twice before succeeding — you'll watch it retry with backoff live:

```bash
curl -X POST localhost:3000/api/queues/<QUEUE_ID>/jobs \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"type":"fail_n_times","payload":{"n":2},"max_attempts":5}'
```

Submit an `always_fail` job to see it land in the Dead Letter Queue after
exhausting its retries, then replay it from the dashboard.

## Tests

```bash
npm test
```

Covers atomic claiming under concurrency, all three backoff strategies, the
DLQ transition, stale-worker reaping, the state machine, and the HTTP API
(auth, validation, pagination, idempotency, batch atomicity, authorization).

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — components and data flow
- [`docs/er-diagram.md`](docs/er-diagram.md) — schema and reasoning
- [`docs/api.md`](docs/api.md) — full REST reference
- [`docs/design-decisions.md`](docs/design-decisions.md) — trade-offs

## Tech stack

Node.js (Express) · PostgreSQL (no ORM — hand-written SQL) · JWT auth ·
`croner` for cron · vanilla HTML/JS dashboard · Docker Compose. Tests use the
built-in `node:test` runner.
