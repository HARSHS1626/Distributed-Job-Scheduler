// THE critical tests: atomic claiming must never hand the same job to two
// workers, under any level of concurrency.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetDatabase, fixtures, insertJob, insertWorker, pool } from './helpers.js';
import { claimJobs } from '../worker/claimer.js';

let queueId;

before(async () => {
  await resetDatabase();
  ({ queueId } = await fixtures());
});
after(() => pool.end());

test('a single job claimed by 10 concurrent workers is claimed exactly once', async () => {
  const job = await insertJob(queueId);
  const workers = await Promise.all(Array.from({ length: 10 }, insertWorker));
  const results = await Promise.all(workers.map(w => claimJobs(w, 1)));
  const claimed = results.flat();
  assert.equal(claimed.length, 1, 'exactly one worker should win the claim');
  assert.equal(claimed[0].id, job.id);
  assert.equal(claimed[0].status, 'claimed');
  assert.equal(claimed[0].attempts, 1);
});

test('100 jobs claimed by 5 concurrent workers: every job claimed exactly once, no duplicates', async () => {
  await pool.query(`DELETE FROM jobs`);
  await Promise.all(Array.from({ length: 100 }, () => insertJob(queueId)));
  const workers = await Promise.all(Array.from({ length: 5 }, insertWorker));
  // Every worker greedily claims in a loop until the queue is drained.
  const claimedByWorker = await Promise.all(workers.map(async (w) => {
    const mine = [];
    for (;;) {
      const batch = await claimJobs(w, 7);
      if (!batch.length) break;
      mine.push(...batch);
    }
    return mine;
  }));
  const all = claimedByWorker.flat().map(j => j.id);
  assert.equal(all.length, 100, 'all 100 jobs claimed');
  assert.equal(new Set(all).size, 100, 'no job claimed twice');
});

test('scheduled (future) jobs are not claimable', async () => {
  await pool.query(`DELETE FROM jobs`);
  await insertJob(queueId, { status: 'scheduled', run_at: new Date(Date.now() + 60000) });
  const w = await insertWorker();
  assert.equal((await claimJobs(w, 10)).length, 0);
});

test('paused queues yield no claims', async () => {
  await pool.query(`DELETE FROM jobs`);
  await insertJob(queueId);
  await pool.query(`UPDATE queues SET is_paused = true WHERE id = $1`, [queueId]);
  const w = await insertWorker();
  assert.equal((await claimJobs(w, 10)).length, 0);
  await pool.query(`UPDATE queues SET is_paused = false WHERE id = $1`, [queueId]);
  assert.equal((await claimJobs(w, 10)).length, 1, 'resumes claiming after unpause');
});

test('per-queue max_concurrency is respected', async () => {
  await pool.query(`DELETE FROM jobs`);
  await pool.query(`UPDATE queues SET max_concurrency = 3 WHERE id = $1`, [queueId]);
  await Promise.all(Array.from({ length: 10 }, () => insertJob(queueId)));
  const w = await insertWorker();
  const first = await claimJobs(w, 10);
  assert.equal(first.length, 3, 'claims capped at queue max_concurrency');
  const second = await claimJobs(w, 10);
  assert.equal(second.length, 0, 'no more claims while 3 are active');
});

test('higher-priority jobs are claimed first', async () => {
  await pool.query(`DELETE FROM jobs`);
  await pool.query(`UPDATE queues SET max_concurrency = 100 WHERE id = $1`, [queueId]);
  const low = await insertJob(queueId);
  await pool.query(`UPDATE jobs SET priority = 0 WHERE id = $1`, [low.id]);
  const high = await insertJob(queueId);
  await pool.query(`UPDATE jobs SET priority = 10 WHERE id = $1`, [high.id]);
  const w = await insertWorker();
  const [claimed] = await claimJobs(w, 1);
  assert.equal(claimed.id, high.id, 'priority 10 beats priority 0');
});
