-- 002: Retry Policies, Projects, Queues

CREATE TABLE retry_policies (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  strategy      TEXT NOT NULL DEFAULT 'exponential'
                CHECK (strategy IN ('fixed', 'linear', 'exponential')),
  base_delay_ms INTEGER NOT NULL DEFAULT 1000 CHECK (base_delay_ms >= 0),
  max_delay_ms  INTEGER NOT NULL DEFAULT 60000 CHECK (max_delay_ms >= base_delay_ms),
  max_retries   INTEGER NOT NULL DEFAULT 3 CHECK (max_retries >= 0),
  jitter        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  api_key    TEXT NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(24), 'hex'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE INDEX idx_projects_org ON projects (org_id);

CREATE TABLE queues (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  priority        INTEGER NOT NULL DEFAULT 0,          -- higher drains first
  max_concurrency INTEGER NOT NULL DEFAULT 10 CHECK (max_concurrency > 0),
  retry_policy_id UUID REFERENCES retry_policies(id) ON DELETE SET NULL,
  is_paused       BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);

CREATE INDEX idx_queues_project ON queues (project_id);
