-- 003: Workers and Heartbeats

CREATE TABLE workers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hostname          TEXT NOT NULL,
  pid               INTEGER NOT NULL,
  status            TEXT NOT NULL DEFAULT 'online'
                    CHECK (status IN ('online', 'draining', 'offline')),
  max_concurrency   INTEGER NOT NULL DEFAULT 5,
  started_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Only online workers are checked by the reaper; partial index keeps it small.
CREATE INDEX idx_workers_heartbeat ON workers (last_heartbeat_at) WHERE status = 'online';

-- Append-only heartbeat log. BIGSERIAL (not UUID): high-volume insert-only
-- table benefits from sequential index locality.
CREATE TABLE worker_heartbeats (
  id          BIGSERIAL PRIMARY KEY,
  worker_id   UUID NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  active_jobs INTEGER NOT NULL DEFAULT 0,
  memory_mb   INTEGER,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_heartbeats_worker ON worker_heartbeats (worker_id, created_at DESC);
