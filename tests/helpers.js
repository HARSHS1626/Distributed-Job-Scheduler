// Test bootstrap: points the app at the scheduler_test database, applies the
// schema fresh, and provides fixture builders.
process.env.DATABASE_URL = 'postgres://scheduler:scheduler@localhost:5432/scheduler_test';

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pool } from '../src/db.js';

export { pool };

export async function resetDatabase() {
  await pool.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  const dir = path.resolve(import.meta.dirname, '../migrations');
  const files = (await readdir(dir)).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    await pool.query(await readFile(path.join(dir, f), 'utf8'));
  }
}

// Minimal fixture chain: user -> org -> project -> queue. Returns ids.
export async function fixtures({ maxConcurrency = 100, retryPolicy = null } = {}) {
  const { rows: [user] } = await pool.query(
    `INSERT INTO users (email, password_hash, name)
     VALUES ('t' || gen_random_uuid() || '@x.com', 'x', 'Test') RETURNING id`);
  const { rows: [org] } = await pool.query(
    `INSERT INTO organizations (name) VALUES ('org') RETURNING id`);
  await pool.query(
    `INSERT INTO organization_members (org_id, user_id) VALUES ($1, $2)`,
    [org.id, user.id]);
  const { rows: [project] } = await pool.query(
    `INSERT INTO projects (org_id, name) VALUES ($1, 'proj') RETURNING id`, [org.id]);
  let policyId = null;
  if (retryPolicy) {
    const { rows: [p] } = await pool.query(
      `INSERT INTO retry_policies (name, strategy, base_delay_ms, max_delay_ms, max_retries, jitter)
       VALUES ('p', $1, $2, $3, $4, false) RETURNING id`,
      [retryPolicy.strategy, retryPolicy.base_delay_ms, retryPolicy.max_delay_ms, retryPolicy.max_retries]);
    policyId = p.id;
  }
  const { rows: [queue] } = await pool.query(
    `INSERT INTO queues (project_id, name, max_concurrency, retry_policy_id)
     VALUES ($1, 'q', $2, $3) RETURNING id`, [project.id, maxConcurrency, policyId]);
  return { userId: user.id, orgId: org.id, projectId: project.id, queueId: queue.id };
}

export async function insertJob(queueId, overrides = {}) {
  const { rows: [job] } = await pool.query(
    `INSERT INTO jobs (queue_id, type, payload, status, run_at, max_attempts, attempts)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [queueId, overrides.type ?? 'sleep', overrides.payload ?? {},
     overrides.status ?? 'queued', overrides.run_at ?? new Date(),
     overrides.max_attempts ?? 3, overrides.attempts ?? 0]);
  return job;
}

export async function insertWorker() {
  const { rows: [w] } = await pool.query(
    `INSERT INTO workers (hostname, pid) VALUES ('test-host', 1) RETURNING id`);
  return w.id;
}
