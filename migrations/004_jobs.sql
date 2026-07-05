-- 004: Jobs, Scheduled (recurring) Jobs, Executions, Logs, Dead Letter Queue

CREATE TABLE jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id        UUID NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  type            TEXT NOT NULL,                        -- handler name
  payload         JSONB NOT NULL DEFAULT '{}',
  status          TEXT NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued','scheduled','claimed','running',
                                    'completed','failed','cancelled','dead')),
  priority        INTEGER NOT NULL DEFAULT 0,           -- per-job override
  run_at          TIMESTAMPTZ NOT NULL DEFAULT now(),   -- scheduling heart
  attempts        INTEGER NOT NULL DEFAULT 0,
  max_attempts    INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  timeout_ms      INTEGER NOT NULL DEFAULT 30000,
  idempotency_key TEXT,
  claimed_by      UUID REFERENCES workers(id) ON DELETE SET NULL,
  claimed_at      TIMESTAMPTZ,
  started_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Idempotent submission: same key on same queue can only exist once.
CREATE UNIQUE INDEX idx_jobs_idempotency
  ON jobs (queue_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- THE index. The worker claim query hits exactly this shape.
-- Partial: completed/dead jobs (the vast majority over time) never bloat it.
CREATE INDEX idx_jobs_claimable
  ON jobs (queue_id, priority DESC, run_at)
  WHERE status IN ('queued', 'scheduled');

CREATE INDEX idx_jobs_status_created ON jobs (status, created_at DESC);
CREATE INDEX idx_jobs_queue ON jobs (queue_id, created_at DESC);
-- For per-queue concurrency counting in the claim query:
CREATE INDEX idx_jobs_active ON jobs (queue_id) WHERE status IN ('claimed','running');

-- Recurring (cron) definitions. Each tick materializes a row in `jobs`.
CREATE TABLE scheduled_jobs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id         UUID NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  cron_expression  TEXT NOT NULL,
  timezone         TEXT NOT NULL DEFAULT 'UTC',
  job_type         TEXT NOT NULL,
  job_payload      JSONB NOT NULL DEFAULT '{}',
  max_attempts     INTEGER NOT NULL DEFAULT 3,
  is_active        BOOLEAN NOT NULL DEFAULT true,
  next_run_at      TIMESTAMPTZ NOT NULL,
  last_enqueued_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (queue_id, name)
);

CREATE INDEX idx_scheduled_next_run ON scheduled_jobs (next_run_at) WHERE is_active;

-- One row per attempt = full retry history for free.
CREATE TABLE job_executions (
  id             BIGSERIAL PRIMARY KEY,
  job_id         UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL,
  worker_id      UUID REFERENCES workers(id) ON DELETE SET NULL,
  status         TEXT NOT NULL DEFAULT 'running'
                 CHECK (status IN ('running','success','failure','timeout')),
  started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at    TIMESTAMPTZ,
  duration_ms    INTEGER,
  error          TEXT,
  UNIQUE (job_id, attempt_number)
);

CREATE INDEX idx_executions_job ON job_executions (job_id);
CREATE INDEX idx_executions_finished ON job_executions (finished_at) WHERE finished_at IS NOT NULL;

CREATE TABLE job_logs (
  id           BIGSERIAL PRIMARY KEY,
  job_id       UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  execution_id BIGINT REFERENCES job_executions(id) ON DELETE CASCADE,
  level        TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('debug','info','warn','error')),
  message      TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_logs_job ON job_logs (job_id, created_at);

-- DLQ: original_job_id is SET NULL (not CASCADE) so the audit record
-- survives even if the source job row is purged.
CREATE TABLE dead_letter_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  original_job_id UUID REFERENCES jobs(id) ON DELETE SET NULL,
  queue_id        UUID NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  job_type        TEXT NOT NULL,
  payload         JSONB NOT NULL,
  failure_reason  TEXT,
  attempts_made   INTEGER NOT NULL,
  moved_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  replayed_at     TIMESTAMPTZ
);

CREATE INDEX idx_dlq_queue ON dead_letter_jobs (queue_id, moved_at DESC);
