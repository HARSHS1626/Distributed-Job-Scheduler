# API Reference

Base URL `http://localhost:3000`. All `/api/*` routes except auth require a
`Authorization: Bearer <JWT>` header. Errors use a uniform envelope:

```json
{ "error": { "code": "bad_request", "message": "validation failed", "details": [ ... ] } }
```

Lists are paginated: `?page=1&limit=20` → `{ "data": [...], "page", "limit", "total" }`.

## Auth
| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/auth/register` | `email, password, name, orgName?` | creates user + org, returns `{ user, token }` |
| POST | `/api/auth/login` | `email, password` | returns `{ user, token }` |
| GET | `/api/auth/me` | — | current user |

## Orgs & projects
| Method | Path | Body / Query |
|---|---|---|
| GET | `/api/orgs` | — |
| GET | `/api/projects` | — |
| POST | `/api/projects` | `org_id, name` |
| DELETE | `/api/projects/:id` | — |
| POST | `/api/projects/:id/queues` | `name, priority?, max_concurrency?, retry_policy?` |
| GET | `/api/projects/:id/queues` | per-queue status counts |

`retry_policy`: `{ strategy: fixed|linear|exponential, base_delay_ms, max_delay_ms, max_retries, jitter? }`

## Queues
| Method | Path | Body / Query |
|---|---|---|
| PATCH | `/api/queues/:id` | `name?, priority?, max_concurrency?, is_paused?` |
| POST | `/api/queues/:id/pause` · `/resume` | — |
| DELETE | `/api/queues/:id` | — |
| GET | `/api/queues/:id/stats` | counts, avg duration, throughput/min |

## Jobs
| Method | Path | Body / Query |
|---|---|---|
| POST | `/api/queues/:id/jobs` | `type, payload?, priority?, max_attempts?, timeout_ms?, idempotency_key?` + one of: nothing (immediate), `delay_ms`, `run_at` |
| POST | `/api/queues/:id/jobs/batch` | `{ jobs: [ ... ] }` (transactional) |
| POST | `/api/queues/:id/schedules` | `name, cron, timezone?, type, payload?` (recurring) |
| GET | `/api/queues/:id/schedules` | list cron schedules |
| GET | `/api/jobs` | `?status=&queue_id=&type=&page=&limit=&sort=` |
| GET | `/api/jobs/:id` | job + executions + logs |
| POST | `/api/jobs/:id/retry` | requeue a failed/dead/cancelled job |
| POST | `/api/jobs/:id/cancel` | cancel a queued/scheduled job |

## Dead letter queue, workers, metrics
| Method | Path | Notes |
|---|---|---|
| GET | `/api/dlq` | `?queue_id=` |
| POST | `/api/dlq/:id/replay` | re-enqueue a fresh copy |
| GET | `/api/workers` | status, active jobs, heartbeat age, health |
| GET | `/api/metrics/overview` | totals, rates, 15-min throughput series |
| GET | `/health` | liveness (unauthenticated) |

## Example

```bash
# submit an immediate job
curl -X POST localhost:3000/api/queues/$Q/jobs \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"type":"send_email","payload":{"to":"a@b.com"}}'

# a delayed job (runs in 30s)
curl ... -d '{"type":"sleep","payload":{"ms":100},"delay_ms":30000}'

# a recurring job (every minute)
curl -X POST localhost:3000/api/queues/$Q/schedules ... \
  -d '{"name":"digest","cron":"* * * * *","type":"send_email","payload":{}}'
```

## Sample job handlers

`sleep`, `compute_sum`, `http_call`, `send_email` (mock), plus two for
demonstrating reliability: `fail_n_times` (fails `n` times then succeeds) and
`always_fail` (exhausts retries → DLQ).
