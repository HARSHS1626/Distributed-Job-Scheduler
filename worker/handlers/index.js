// Job handler registry. A handler is: async (payload, log) => result
// `log(level, message)` writes to job_logs, visible live in the dashboard.
//
// In a real deployment these would be the application's business tasks
// (send email, generate report, sync data). The set below demonstrates the
// platform: success, latency, deterministic failure (to show retries + DLQ),
// timeouts, and outbound HTTP.

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export const handlers = {
  // Sleeps payload.ms (default 1000) then succeeds.
  async sleep(payload, log) {
    const ms = Number(payload.ms ?? 1000);
    await log('info', `sleeping ${ms}ms`);
    await sleep(ms);
    return { slept: ms };
  },

  // Fails until attempt > payload.n — demonstrates retry/backoff/DLQ.
  // Uses the attempt number passed by the executor, so it's stateless.
  async fail_n_times(payload, log, ctx) {
    const n = Number(payload.n ?? 2);
    await log('info', `attempt ${ctx.attempt} of job that fails first ${n} time(s)`);
    if (ctx.attempt <= n) {
      throw new Error(`simulated failure (attempt ${ctx.attempt}/${n})`);
    }
    return { succeededOnAttempt: ctx.attempt };
  },

  // Always fails — the fast track to the Dead Letter Queue.
  async always_fail(payload, log) {
    await log('warn', 'this job is configured to always fail');
    throw new Error(payload.message ?? 'intentional permanent failure');
  },

  // Simple CPU work: sums 1..n.
  async compute_sum(payload, log) {
    const n = Number(payload.n ?? 1e6);
    let sum = 0;
    for (let i = 1; i <= n; i++) sum += i;
    await log('info', `sum(1..${n}) = ${sum}`);
    return { n, sum };
  },

  // Outbound HTTP call with the job's own timeout enforced by the executor.
  async http_call(payload, log) {
    if (!payload.url) throw new Error('payload.url is required');
    await log('info', `GET ${payload.url}`);
    const res = await fetch(payload.url);
    await log('info', `status ${res.status}`);
    return { status: res.status };
  },

  // Pretends to send an email.
  async send_email(payload, log) {
    await log('info', `sending email to ${payload.to ?? 'nobody@example.com'}`);
    await sleep(200 + Math.random() * 400);
    await log('info', 'email accepted by (mock) SMTP relay');
    return { to: payload.to, messageId: `mock-${Date.now()}` };
  },
};
