/* Conveyor dashboard — zero dependencies, no build step.
   Polls the REST API every 2.5s and re-renders. */

const $ = (sel) => document.querySelector(sel);
const state = {
  token: localStorage.getItem('token') || null,
  tab: 'overview',
  page: 1,
  project: null,
  queues: [],
  filters: { status: '', queue_id: '' },
};

// ---------- api ----------
async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${state.token}`,
      ...opts.headers,
    },
  });
  if (res.status === 401) { logout(); throw new Error('unauthorized'); }
  const body = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(body?.error?.message || res.statusText);
  return body;
}

// ---------- auth ----------
function showLogin() { $('#login-view').classList.remove('hidden'); $('#app-view').classList.add('hidden'); }
function showApp() { $('#login-view').classList.add('hidden'); $('#app-view').classList.remove('hidden'); }
function logout() { localStorage.removeItem('token'); state.token = null; showLogin(); }

async function login() {
  const email = $('#login-email').value, password = $('#login-password').value;
  try {
    const { token } = await (await fetch('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })).json().then(b => { if (b.error) throw new Error(b.error.message); return b; });
    state.token = token; localStorage.setItem('token', token);
    boot();
  } catch (e) { loginError(e.message); }
}

async function registerUser() {
  const body = {
    email: $('#login-email').value, password: $('#login-password').value,
    name: $('#reg-name').value, orgName: $('#reg-org').value || undefined,
  };
  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const b = await res.json();
    if (b.error) throw new Error(b.error.details?.[0]?.message || b.error.message);
    state.token = b.token; localStorage.setItem('token', b.token);
    boot();
  } catch (e) { loginError(e.message); }
}

function loginError(msg) {
  const el = $('#login-error'); el.textContent = msg; el.classList.remove('hidden');
}

// ---------- boot & polling ----------
let pollTimer;
async function boot() {
  try {
    const me = await api('/auth/me');
    $('#user-email').textContent = me.email;
  } catch { return; }
  showApp();
  const projects = await api('/projects');
  state.project = projects[0] || null;
  await refresh();
  clearInterval(pollTimer);
  pollTimer = setInterval(refresh, 2500);
}

async function refresh() {
  try {
    const [overview] = await Promise.all([api('/metrics/overview')]);
    renderPipeline(overview);
    if (state.tab === 'overview') renderOverview(overview);
    if (state.tab === 'queues') renderQueues();
    if (state.tab === 'jobs') renderJobs();
    if (state.tab === 'workers') renderWorkers();
    if (state.tab === 'dlq') renderDlq();
    $('#live-dot').style.background = 'var(--ok)';
  } catch (e) {
    $('#live-dot').style.background = 'var(--bad)';
  }
}

// ---------- pipeline strip ----------
function renderPipeline(o) {
  $('#p-pending').textContent = o.totals.pending;
  $('#p-active').textContent = o.totals.active;
  $('#p-completed').textContent = o.totals.completed;
  $('#p-dead').textContent = o.totals.dead;
}

// ---------- overview ----------
function renderOverview(o) {
  $('#overview-cards').innerHTML = `
    <div class="card"><div class="k">Throughput</div>
      <div class="v ok">${o.rate.completed_last_min}<span class="sub">/min</span></div>
      <div class="sub">completed in the last minute</div></div>
    <div class="card"><div class="k">Failed attempts</div>
      <div class="v ${o.rate.failed_last_min ? 'bad' : ''}">${o.rate.failed_last_min}<span class="sub">/min</span></div>
      <div class="sub">includes retried attempts</div></div>
    <div class="card"><div class="k">Avg duration</div>
      <div class="v info">${o.rate.avg_duration_ms}<span class="sub">ms</span></div>
      <div class="sub">successful runs, last 5 min</div></div>
    <div class="card"><div class="k">Workers online</div>
      <div class="v signal">${o.workers.online}</div>
      <div class="sub">heartbeat &lt; 30s old</div></div>`;
  renderChart(o.series);
}

// Hand-rolled SVG bar chart — no chart library, no CDN, works offline.
function renderChart(series) {
  const W = 1060, H = 190, pad = { l: 34, r: 8, t: 10, b: 22 };
  // Build a continuous 15-minute window, filling gaps with zeros.
  const byMin = Object.fromEntries(series.map(s => [new Date(s.minute).getTime(), s]));
  const now = new Date(); now.setSeconds(0, 0);
  const mins = Array.from({ length: 15 }, (_, i) => {
    const t = new Date(now.getTime() - (14 - i) * 60000).getTime();
    return { t, completed: byMin[t]?.completed ?? 0, failed: byMin[t]?.failed ?? 0 };
  });
  const max = Math.max(4, ...mins.map(m => m.completed + m.failed));
  const iw = (W - pad.l - pad.r) / 15;
  const y = v => H - pad.b - (v / max) * (H - pad.t - pad.b);
  let bars = '', labels = '';
  mins.forEach((m, i) => {
    const x = pad.l + i * iw + 3, bw = iw - 6;
    const hC = (H - pad.b) - y(m.completed);
    const hF = (H - pad.b) - y(m.failed);
    bars += `<rect x="${x}" y="${y(m.completed)}" width="${bw}" height="${hC}" fill="var(--ok)" rx="2"/>`;
    if (m.failed) bars += `<rect x="${x}" y="${y(m.completed) - hF - 1}" width="${bw}" height="${hF}" fill="var(--bad)" rx="2"/>`;
    if (i % 3 === 0) {
      const d = new Date(m.t);
      labels += `<text x="${x + bw / 2}" y="${H - 6}" fill="var(--muted)" font-size="10" text-anchor="middle">${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</text>`;
    }
  });
  const grid = [0, .5, 1].map(f => {
    const gy = y(max * f);
    return `<line x1="${pad.l}" y1="${gy}" x2="${W - pad.r}" y2="${gy}" stroke="var(--line)" stroke-dasharray="3 4"/>
      <text x="${pad.l - 6}" y="${gy + 3}" fill="var(--muted)" font-size="10" text-anchor="end">${Math.round(max * f)}</text>`;
  }).join('');
  $('#chart').innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${grid}${bars}${labels}</svg>`;
}

// ---------- queues ----------
async function renderQueues() {
  if (!state.project) return;
  $('#queues-project').textContent = `project: ${state.project.name}`;
  const queues = await api(`/projects/${state.project.id}/queues`);
  state.queues = queues;
  $('#queues-table tbody').innerHTML = queues.map(q => `
    <tr>
      <td>${q.name}</td>
      <td>${q.priority}</td>
      <td>${q.max_concurrency}</td>
      <td>${q.retry_strategy ? `${q.retry_strategy} ×${q.max_retries}` : '—'}</td>
      <td>${q.pending}</td><td>${q.active}</td><td>${q.completed}</td><td>${q.dead}</td>
      <td><span class="status ${q.is_paused ? 'failed' : 'completed'}">${q.is_paused ? 'PAUSED' : 'ACTIVE'}</span></td>
      <td><button class="btn btn-sm" data-queue="${q.id}" data-paused="${q.is_paused}">
        ${q.is_paused ? 'Resume' : 'Pause'}</button></td>
    </tr>`).join('');
  document.querySelectorAll('#queues-table [data-queue]').forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const paused = btn.dataset.paused === 'true';
      await api(`/queues/${btn.dataset.queue}/${paused ? 'resume' : 'pause'}`, { method: 'POST' });
      renderQueues();
    };
  });
}

// ---------- jobs ----------
async function renderJobs() {
  const f = state.filters;
  const qs = new URLSearchParams({ page: state.page, limit: 15 });
  if (f.status) qs.set('status', f.status);
  if (f.queue_id) qs.set('queue_id', f.queue_id);
  const { data, page, total, limit } = await api(`/jobs?${qs}`);
  $('#jobs-table tbody').innerHTML = data.map(j => `
    <tr data-job="${j.id}">
      <td title="${j.id}">${j.id.slice(0, 8)}</td>
      <td>${j.type}</td>
      <td>${j.queue_name}</td>
      <td><span class="status ${j.status}">${j.status}</span></td>
      <td>${j.attempts}/${j.max_attempts}</td>
      <td>${fmtTime(j.run_at)}</td>
      <td>${fmtTime(j.created_at)}</td>
    </tr>`).join('') || `<tr><td colspan="7" class="muted">no jobs match the filter</td></tr>`;
  $('#page-info').textContent = `page ${page} of ${Math.max(1, Math.ceil(total / limit))} — ${total} jobs`;
  document.querySelectorAll('#jobs-table [data-job]').forEach(tr => {
    tr.onclick = () => openDrawer(tr.dataset.job);
  });
  // keep queue filter options fresh
  if (state.project) {
    const queues = state.queues.length ? state.queues
      : await api(`/projects/${state.project.id}/queues`);
    state.queues = queues;
    const sel = $('#filter-queue');
    const current = sel.value;
    sel.innerHTML = `<option value="">all queues</option>` +
      queues.map(q => `<option value="${q.id}">${q.name}</option>`).join('');
    sel.value = current;
  }
}

// ---------- job drawer ----------
async function openDrawer(jobId) {
  const j = await api(`/jobs/${jobId}`);
  $('#drawer-title').textContent = `${j.type} — ${j.id.slice(0, 8)}`;
  const attempts = j.executions.map(e => `
    <div class="attempt ${e.status}">
      attempt ${e.attempt_number} — ${e.status}
      ${e.duration_ms != null ? `(${e.duration_ms}ms)` : ''}
      ${e.hostname ? `on ${e.hostname}` : ''}
      ${e.error ? `<br>↳ ${esc(e.error)}` : ''}
    </div>`).join('') || '<span class="muted">no attempts yet</span>';
  const logs = j.logs.map(l => `
    <div class="log-line"><span class="lvl-${l.level}">[${l.level}]</span>
      ${fmtTime(l.created_at)} — ${esc(l.message)}</div>`).join('')
    || '<span class="muted">no logs</span>';
  $('#drawer-body').innerHTML = `
    <div class="kv">
      <span class="k">status</span><span><span class="status ${j.status}">${j.status}</span></span>
      <span class="k">queue</span><span>${j.queue_name}</span>
      <span class="k">attempts</span><span>${j.attempts} / ${j.max_attempts}</span>
      <span class="k">run at</span><span>${fmtTime(j.run_at)}</span>
      <span class="k">created</span><span>${fmtTime(j.created_at)}</span>
      ${j.completed_at ? `<span class="k">finished</span><span>${fmtTime(j.completed_at)}</span>` : ''}
      ${j.last_error ? `<span class="k">last error</span><span>${esc(j.last_error)}</span>` : ''}
    </div>
    <h3>Payload</h3><pre class="payload">${esc(JSON.stringify(j.payload, null, 2))}</pre>
    <h3>Attempts</h3>${attempts}
    <h3>Logs</h3>${logs}
    <div class="drawer-actions">
      ${['failed', 'dead', 'cancelled'].includes(j.status)
        ? `<button class="btn" id="act-retry">Retry job</button>` : ''}
      ${['queued', 'scheduled'].includes(j.status)
        ? `<button class="btn btn-danger" id="act-cancel">Cancel job</button>` : ''}
    </div>`;
  $('#drawer').classList.remove('hidden');
  $('#drawer-overlay').classList.remove('hidden');
  const retry = $('#act-retry'), cancel = $('#act-cancel');
  if (retry) retry.onclick = async () => { await api(`/jobs/${j.id}/retry`, { method: 'POST' }); openDrawer(j.id); };
  if (cancel) cancel.onclick = async () => { await api(`/jobs/${j.id}/cancel`, { method: 'POST' }); openDrawer(j.id); };
}
function closeDrawer() {
  $('#drawer').classList.add('hidden');
  $('#drawer-overlay').classList.add('hidden');
}

// ---------- workers ----------
async function renderWorkers() {
  const workers = await api('/workers');
  $('#workers-cards').innerHTML = workers.map(w => `
    <div class="card worker-card">
      <span class="health ${w.status === 'offline' ? 'off' : w.status === 'draining' ? 'drain' : (w.healthy ? 'on' : 'off')}"></span>
      <div class="k">${w.hostname} · pid ${w.pid}</div>
      <div class="v ${w.status === 'online' ? 'signal' : ''}">${w.active_jobs}<span class="sub">/${w.max_concurrency} slots</span></div>
      <div class="sub">${w.status} — heartbeat ${w.status === 'offline' ? '—' : Math.round(w.heartbeat_age_ms / 1000) + 's ago'}</div>
      <div class="sub">up since ${fmtTime(w.started_at)}</div>
    </div>`).join('') || '<span class="muted">no workers registered yet</span>';
}

// ---------- dlq ----------
async function renderDlq() {
  const { data } = await api('/dlq?limit=50');
  $('#dlq-table tbody').innerHTML = data.map(d => `
    <tr>
      <td>${d.job_type}</td>
      <td>${d.queue_name}</td>
      <td title="${esc(d.failure_reason || '')}">${esc((d.failure_reason || '').slice(0, 60))}</td>
      <td>${d.attempts_made}</td>
      <td>${fmtTime(d.moved_at)}</td>
      <td>${d.replayed_at
        ? `<span class="muted">replayed</span>`
        : `<button class="btn btn-sm" data-replay="${d.id}">Replay</button>`}</td>
    </tr>`).join('') || `<tr><td colspan="6" class="muted">dead letter queue is empty 🎉</td></tr>`;
  document.querySelectorAll('#dlq-table [data-replay]').forEach(btn => {
    btn.onclick = async () => { await api(`/dlq/${btn.dataset.replay}/replay`, { method: 'POST' }); renderDlq(); };
  });
}

// ---------- helpers ----------
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtTime = (t) => t ? new Date(t).toLocaleTimeString('en-GB') : '—';

// ---------- wiring ----------
document.querySelectorAll('.tab').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
    btn.classList.add('active');
    state.tab = btn.dataset.tab;
    $(`#tab-${state.tab}`).classList.remove('hidden');
    refresh();
  };
});
$('#login-btn').onclick = login;
$('#login-password').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
$('#show-register').onclick = (e) => { e.preventDefault(); $('#register-fields').classList.toggle('hidden'); };
$('#register-btn').onclick = registerUser;
$('#logout-btn').onclick = logout;
$('#drawer-close').onclick = closeDrawer;
$('#drawer-overlay').onclick = closeDrawer;
$('#filter-status').onchange = (e) => { state.filters.status = e.target.value; state.page = 1; renderJobs(); };
$('#filter-queue').onchange = (e) => { state.filters.queue_id = e.target.value; state.page = 1; renderJobs(); };
$('#prev-page').onclick = () => { if (state.page > 1) { state.page--; renderJobs(); } };
$('#next-page').onclick = () => { state.page++; renderJobs(); };

state.token ? boot() : showLogin();
