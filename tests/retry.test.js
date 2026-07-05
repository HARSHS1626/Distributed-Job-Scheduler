// Retry strategies + the failure path: retry with backoff, then DLQ.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetDatabase, fixtures, insertJob, pool } from './helpers.js';
import { computeBackoffMs, handleFailure } from '../src/services/retryService.js';
import { withTransaction } from '../src/db.js';

before(resetDatabase);
after(() => pool.end());

const noJitter = { jitter: false, base_delay_ms: 1000, max_delay_ms: 60000 };

test('fixed backoff: constant delay', () => {
  for (const attempt of [1, 2, 5]) {
    assert.equal(computeBackoffMs({ ...noJitter, strategy: 'fixed' }, attempt), 1000);
  }
});

test('linear backoff: base * attempt', () => {
  assert.equal(computeBackoffMs({ ...noJitter, strategy: 'linear' }, 1), 1000);
  assert.equal(computeBackoffMs({ ...noJitter, strategy: 'linear' }, 3), 3000);
});

test('exponential backoff: base * 2^(n-1), capped at max_delay_ms', () => {
  const p = { ...noJitter, strategy: 'exponential' };
  assert.equal(computeBackoffMs(p, 1), 1000);
  assert.equal(computeBackoffMs(p, 2), 2000);
  assert.equal(computeBackoffMs(p, 4), 8000);
  assert.equal(computeBackoffMs(p, 10), 60000, 'capped at max');
});

test('jitter keeps delay within [0.5x, 1.0x]', () => {
  const p = { strategy: 'fixed', base_delay_ms: 1000, max_delay_ms: 60000, jitter: true };
  for (let i = 0; i < 50; i++) {
    const d = computeBackoffMs(p, 1);
    assert.ok(d >= 500 && d <= 1000, `jittered delay ${d} out of range`);
  }
});

test('failed job below max attempts is requeued with future run_at', async () => {
  const { queueId } = await fixtures();
  const job = await insertJob(queueId, { attempts: 1, max_attempts: 3 });
  const result = await withTransaction(tx =>
    handleFailure(tx, job, { ...noJitter, strategy: 'fixed', max_retries: 2 }, 'boom'));
  assert.equal(result.outcome, 'retried');
  const { rows: [row] } = await pool.query(`SELECT * FROM jobs WHERE id = $1`, [job.id]);
  assert.equal(row.status, 'queued');
  assert.ok(new Date(row.run_at) > new Date(), 'run_at pushed into the future');
  assert.equal(row.last_error, 'boom');
});

test('job that exhausts attempts goes to the dead letter queue', async () => {
  const { queueId } = await fixtures();
  const job = await insertJob(queueId, { attempts: 3, max_attempts: 3, type: 'always_fail' });
  const result = await withTransaction(tx =>
    handleFailure(tx, job, { ...noJitter, strategy: 'fixed', max_retries: 2 }, 'final failure'));
  assert.equal(result.outcome, 'dead');
  const { rows: [row] } = await pool.query(`SELECT status FROM jobs WHERE id = $1`, [job.id]);
  assert.equal(row.status, 'dead');
  const { rows: [dlq] } = await pool.query(
    `SELECT * FROM dead_letter_jobs WHERE original_job_id = $1`, [job.id]);
  assert.ok(dlq, 'DLQ entry created');
  assert.equal(dlq.failure_reason, 'final failure');
  assert.equal(dlq.attempts_made, 3);
});
