// State machine + scheduler behavior: promotion of delayed jobs, cron
// materialization, stale-worker reaping.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetDatabase, fixtures, insertJob, insertWorker, pool } from './helpers.js';
import { claimJobs } from '../worker/claimer.js';

before(resetDatabase);
after(() => pool.end());

test('delayed job is not claimable until promoted after run_at passes', async () => {
  const { queueId } = await fixtures();
  const job = await insertJob(queueId, {
    status: 'scheduled', run_at: new Date(Date.now() - 1000), // already due
  });
  const w = await insertWorker();
  // Still 'scheduled' -> not claimable (claim only takes status='queued')
  assert.equal((await claimJobs(w, 5)).length, 0);
  // The scheduler's promotion step:
  await pool.query(
    `UPDATE jobs SET status = 'queued' WHERE status = 'scheduled' AND run_at <= now()`);
  const claimed = await claimJobs(w, 5);
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].id, job.id);
});

test('stale worker reaping requeues its in-flight jobs', async () => {
  const { queueId } = await fixtures();
  const w = await insertWorker();
  const job = await insertJob(queueId);
  const [claimed] = await claimJobs(w, 1);
  assert.equal(claimed.id, job.id);
  // Simulate a heartbeat that stopped 60s ago:
  await pool.query(
    `UPDATE workers SET last_heartbeat_at = now() - interval '60 seconds' WHERE id = $1`, [w]);
  // Reaper logic (same statements the scheduler runs):
  const { rows: dead } = await pool.query(
    `UPDATE workers SET status = 'offline'
     WHERE status = 'online' AND last_heartbeat_at < now() - interval '30 seconds'
     RETURNING id`);
  assert.equal(dead.length, 1);
  await pool.query(
    `UPDATE jobs SET status = 'queued', claimed_by = NULL
     WHERE claimed_by = ANY($1) AND status IN ('claimed','running')`, [[w]]);
  const { rows: [row] } = await pool.query(`SELECT status, attempts FROM jobs WHERE id = $1`, [job.id]);
  assert.equal(row.status, 'queued', 'orphaned job requeued');
  assert.equal(row.attempts, 1, 'interrupted attempt still counts toward the max');
  // And it is claimable again by a healthy worker:
  const w2 = await insertWorker();
  assert.equal((await claimJobs(w2, 1)).length, 1);
});

test('database CHECK constraint rejects an illegal status', async () => {
  const { queueId } = await fixtures();
  await assert.rejects(
    pool.query(`INSERT INTO jobs (queue_id, type, status) VALUES ($1, 'x', 'exploded')`, [queueId]),
    /check constraint/i,
  );
});
