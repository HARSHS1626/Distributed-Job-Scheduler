// HTTP-level tests: auth, validation, pagination, idempotency, batch atomicity.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetDatabase, pool } from './helpers.js';
import { createApp } from '../src/app.js';

let server, base;

before(async () => {
  await resetDatabase();
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.close(); return pool.end(); });

const post = (path, body, token) => fetch(base + path, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  },
  body: JSON.stringify(body),
});

test('full flow: register -> project -> queue -> job -> list with auth', async () => {
  // register
  let res = await post('/api/auth/register', {
    email: 'api@test.com', password: 'password123', name: 'API Test',
  });
  assert.equal(res.status, 201);
  const { token } = await res.json();

  // weak password rejected
  res = await post('/api/auth/register', { email: 'x@y.com', password: 'short', name: 'X' });
  assert.equal(res.status, 400);
  const err = await res.json();
  assert.equal(err.error.code, 'bad_request');
  assert.ok(err.error.details.some(d => d.path === 'password'));

  // unauthenticated request rejected
  res = await fetch(`${base}/api/jobs`);
  assert.equal(res.status, 401);

  // create project + queue
  const orgs = await (await fetch(`${base}/api/orgs`, {
    headers: { Authorization: `Bearer ${token}` } })).json();
  res = await post('/api/projects', { org_id: orgs[0].id, name: 'p1' }, token);
  const project = await res.json();
  res = await post(`/api/projects/${project.id}/queues`, { name: 'q1' }, token);
  assert.equal(res.status, 201);
  const queue = await res.json();

  // duplicate queue name -> 409 via unique constraint
  res = await post(`/api/projects/${project.id}/queues`, { name: 'q1' }, token);
  assert.equal(res.status, 409);

  // create jobs and paginate
  for (let i = 0; i < 25; i++) {
    await post(`/api/queues/${queue.id}/jobs`, { type: 'sleep', payload: { i } }, token);
  }
  res = await fetch(`${base}/api/jobs?limit=10&page=2`, {
    headers: { Authorization: `Bearer ${token}` } });
  const page = await res.json();
  assert.equal(page.data.length, 10);
  assert.equal(page.page, 2);
  assert.equal(page.total, 25);

  // idempotency: second submit with same key -> 409
  await post(`/api/queues/${queue.id}/jobs`,
    { type: 'sleep', idempotency_key: 'once' }, token);
  res = await post(`/api/queues/${queue.id}/jobs`,
    { type: 'sleep', idempotency_key: 'once' }, token);
  assert.equal(res.status, 409);

  // another user cannot see this queue (authorization chain)
  const { token: intruder } = await (await post('/api/auth/register', {
    email: 'intruder@test.com', password: 'password123', name: 'Intruder',
  })).json();
  res = await post(`/api/queues/${queue.id}/jobs`, { type: 'sleep' }, intruder);
  assert.equal(res.status, 404, 'foreign queues are invisible, not just forbidden');
});

test('batch insert is atomic: an invalid job rolls back the whole batch', async () => {
  const { token } = await (await post('/api/auth/register', {
    email: 'batch@test.com', password: 'password123', name: 'B',
  })).json();
  const orgs = await (await fetch(`${base}/api/orgs`, {
    headers: { Authorization: `Bearer ${token}` } })).json();
  const project = await (await post('/api/projects', { org_id: orgs[0].id, name: 'pb' }, token)).json();
  const queue = await (await post(`/api/projects/${project.id}/queues`, { name: 'qb' }, token)).json();

  const before = (await pool.query(
    `SELECT count(*)::int AS n FROM jobs WHERE queue_id = $1`, [queue.id])).rows[0].n;
  // second job invalid (missing type) -> zod rejects the whole request
  const res = await post(`/api/queues/${queue.id}/jobs/batch`,
    { jobs: [{ type: 'sleep' }, { payload: {} }] }, token);
  assert.equal(res.status, 400);
  const after = (await pool.query(
    `SELECT count(*)::int AS n FROM jobs WHERE queue_id = $1`, [queue.id])).rows[0].n;
  assert.equal(after, before, 'no partial batch was written');
});
