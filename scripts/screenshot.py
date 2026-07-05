#!/usr/bin/env python3
"""Render static, fully-populated dashboard snapshots for the PDF report.

wkhtmltoimage ships an old WebKit that can't run the real dashboard's modern
JS, so we generate static HTML that reuses the real stylesheet and inlines the
captured API data (including a pre-computed SVG chart). Visually identical to
the live dashboard.
"""
import json, subprocess, html, datetime, pathlib

SNAP = pathlib.Path("/tmp/snap")
OUT = pathlib.Path("/tmp/shots"); OUT.mkdir(exist_ok=True)
CSS = pathlib.Path("dashboard/style.css").read_text()

def load(n): return json.load(open(SNAP / f"{n}.json"))
def esc(s): return html.escape(str(s))
def t(ts):
    if not ts: return "—"
    return datetime.datetime.fromisoformat(ts.replace("Z","+00:00")).strftime("%H:%M:%S")

def page(body, title):
    return f"""<!DOCTYPE html><html><head><meta charset="utf-8"><style>{CSS}
    body{{background:#12161d}} .shot{{max-width:1120px;margin:0 auto;padding:20px}}</style></head>
    <body><div id="app-view"><header class="topbar">
      <div class="brand-inline"><span class="brand-mark">▮▮▮</span> CONVEYOR</div>
      <nav class="tabs">{tabs(title)}</nav>
      <div class="topbar-right"><span class="live-dot"></span>
        <span class="muted">demo@example.com</span>
        <button class="btn btn-ghost">Sign out</button></div>
    </header>{pipeline()}<div class="shot">{body}</div></div></body></html>"""

def tabs(active):
    names = ["overview","queues","jobs","workers","dlq"]
    labels = {"overview":"Overview","queues":"Queues","jobs":"Jobs","workers":"Workers","dlq":"Dead Letters"}
    return "".join(f'<button class="tab{" active" if n==active else ""}">{labels[n]}</button>' for n in names)

def pipeline():
    o = load("overview")["totals"]
    return f"""<div class="pipeline">
      <div class="stage"><span class="stage-count">{o['pending']}</span><span class="stage-name">queued</span></div>
      <div class="flow">▸▸▸</div>
      <div class="stage"><span class="stage-count">{o['active']}</span><span class="stage-name">in flight</span></div>
      <div class="flow">▸▸▸</div>
      <div class="stage ok"><span class="stage-count">{o['completed']}</span><span class="stage-name">completed</span></div>
      <div class="stage bad"><span class="stage-count">{o['dead']}</span><span class="stage-name">dead</span></div>
    </div>"""

def svg_chart(series):
    W,H,pad = 1060,190,{"l":34,"r":8,"t":10,"b":22}
    by={}
    for s in series:
        key=datetime.datetime.fromisoformat(s["minute"].replace("Z","+00:00"))
        by[key.replace(second=0,microsecond=0)]=s
    now=datetime.datetime.now(datetime.timezone.utc).replace(second=0,microsecond=0)
    mins=[]
    for i in range(15):
        m=now-datetime.timedelta(minutes=14-i)
        s=by.get(m,{})
        mins.append((m,s.get("completed",0),s.get("failed",0)))
    mx=max([4]+[c+f for _,c,f in mins])
    iw=(W-pad["l"]-pad["r"])/15
    def y(v): return H-pad["b"]-(v/mx)*(H-pad["t"]-pad["b"])
    bars=labels=""
    for i,(m,c,f) in enumerate(mins):
        x=pad["l"]+i*iw+3; bw=iw-6
        hc=(H-pad["b"])-y(c)
        bars+=f'<rect x="{x:.1f}" y="{y(c):.1f}" width="{bw:.1f}" height="{hc:.1f}" fill="#3ecf8e" rx="2"/>'
        if f:
            hf=(H-pad["b"])-y(f)
            bars+=f'<rect x="{x:.1f}" y="{y(c)-hf-1:.1f}" width="{bw:.1f}" height="{hf:.1f}" fill="#f06860" rx="2"/>'
        if i%3==0:
            labels+=f'<text x="{x+bw/2:.1f}" y="{H-6}" fill="#7d8896" font-size="10" text-anchor="middle">{m.strftime("%H:%M")}</text>'
    grid=""
    for fr in (0,.5,1):
        gy=y(mx*fr)
        grid+=f'<line x1="{pad["l"]}" y1="{gy:.1f}" x2="{W-pad["r"]}" y2="{gy:.1f}" stroke="#2c3644" stroke-dasharray="3 4"/>'
        grid+=f'<text x="{pad["l"]-6}" y="{gy+3:.1f}" fill="#7d8896" font-size="10" text-anchor="end">{round(mx*fr)}</text>'
    return f'<svg viewBox="0 0 {W} {H}">{grid}{bars}{labels}</svg>'

def overview_body():
    o=load("overview")
    cards=f"""<div class="cards">
      <div class="card"><div class="k">Throughput</div><div class="v ok">{o['rate']['completed_last_min']}<span class="sub">/min</span></div><div class="sub">completed in the last minute</div></div>
      <div class="card"><div class="k">Failed attempts</div><div class="v{' bad' if o['rate']['failed_last_min'] else ''}">{o['rate']['failed_last_min']}<span class="sub">/min</span></div><div class="sub">includes retried attempts</div></div>
      <div class="card"><div class="k">Avg duration</div><div class="v info">{o['rate']['avg_duration_ms']}<span class="sub">ms</span></div><div class="sub">successful runs, last 5 min</div></div>
      <div class="card"><div class="k">Workers online</div><div class="v signal">{o['workers']['online']}</div><div class="sub">heartbeat &lt; 30s old</div></div>
    </div>"""
    chart=f"""<div class="panel"><div class="panel-head"><h2>Throughput — last 15 minutes</h2><span class="muted">per minute</span></div>
      <div class="chart">{svg_chart(o['series'])}</div>
      <div class="legend"><span><i class="swatch ok"></i>completed</span><span><i class="swatch bad"></i>failed attempts</span></div></div>"""
    return cards+chart

def queues_body():
    qs=load("queues")
    rows=""
    for q in qs:
        retry=f"{q['retry_strategy']} ×{q['max_retries']}" if q.get('retry_strategy') else "—"
        state=("PAUSED","failed") if q['is_paused'] else ("ACTIVE","completed")
        rows+=f"""<tr><td>{esc(q['name'])}</td><td>{q['priority']}</td><td>{q['max_concurrency']}</td>
          <td>{retry}</td><td>{q['pending']}</td><td>{q['active']}</td><td>{q['completed']}</td><td>{q['dead']}</td>
          <td><span class="status {state[1]}">{state[0]}</span></td>
          <td><button class="btn btn-sm">{'Resume' if q['is_paused'] else 'Pause'}</button></td></tr>"""
    return f"""<div class="panel-head"><h2>Queues</h2><span class="muted">project: payments</span></div>
      <table class="table"><thead><tr><th>Queue</th><th>Priority</th><th>Concurrency</th><th>Retry</th>
      <th>Pending</th><th>Active</th><th>Completed</th><th>Dead</th><th>State</th><th></th></tr></thead>
      <tbody>{rows}</tbody></table>"""

def jobs_body():
    d=load("jobs")
    rows=""
    for j in d["data"]:
        rows+=f"""<tr><td title="{j['id']}">{j['id'][:8]}</td><td>{esc(j['type'])}</td><td>{esc(j['queue_name'])}</td>
          <td><span class="status {j['status']}">{j['status']}</span></td><td>{j['attempts']}/{j['max_attempts']}</td>
          <td>{t(j['run_at'])}</td><td>{t(j['created_at'])}</td></tr>"""
    return f"""<div class="panel-head"><h2>Jobs</h2><div class="filters">
      <select><option>all statuses</option></select><select><option>all queues</option></select></div></div>
      <table class="table"><thead><tr><th>ID</th><th>Type</th><th>Queue</th><th>Status</th>
      <th>Attempts</th><th>Run at</th><th>Created</th></tr></thead><tbody>{rows}</tbody></table>
      <div class="pager"><button class="btn btn-ghost">‹ prev</button>
      <span class="muted">page 1 of {max(1,-(-d['total']//d['limit']))} — {d['total']} jobs</span>
      <button class="btn btn-ghost">next ›</button></div>"""

def workers_body():
    ws=load("workers")
    cards=""
    for w in ws:
        cls="on" if (w['status']=='online' and w.get('healthy')) else ("drain" if w['status']=='draining' else "off")
        age="—" if w['status']=='offline' else f"{round(float(w['heartbeat_age_ms'])/1000)}s ago"
        cards+=f"""<div class="card worker-card"><span class="health {cls}"></span>
          <div class="k">{esc(w['hostname'])} · pid {w['pid']}</div>
          <div class="v {'signal' if w['status']=='online' else ''}">{w['active_jobs']}<span class="sub">/{w['max_concurrency']} slots</span></div>
          <div class="sub">{w['status']} — heartbeat {age}</div>
          <div class="sub">up since {t(w['started_at'])}</div></div>"""
    return f"""<div class="panel-head"><h2>Workers</h2></div><div class="cards">{cards}</div>"""

def dlq_body():
    d=load("dlq")
    rows=""
    for e in d["data"]:
        rows+=f"""<tr><td>{esc(e['job_type'])}</td><td>{esc(e['queue_name'])}</td>
          <td>{esc((e['failure_reason'] or '')[:60])}</td><td>{e['attempts_made']}</td>
          <td>{t(e['moved_at'])}</td><td><button class="btn btn-sm">Replay</button></td></tr>"""
    return f"""<div class="panel-head"><h2>Dead Letter Queue</h2><span class="muted">jobs that exhausted every retry</span></div>
      <table class="table"><thead><tr><th>Type</th><th>Queue</th><th>Failure</th><th>Attempts</th><th>Moved</th><th></th></tr></thead>
      <tbody>{rows}</tbody></table>"""

def render(name, body, title, height=780):
    hp=OUT/f"{name}.html"; hp.write_text(page(body,title))
    subprocess.run(["wkhtmltoimage","--width","1200","--height",str(height),
                    "--quality","92","--enable-local-file-access",
                    str(hp), str(OUT/f"{name}.png")], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"  ✓ {name}.png")

print("rendering dashboard screenshots...")
render("overview", overview_body(), "overview", 760)
render("queues", queues_body(), "queues", 560)
render("jobs", jobs_body(), "jobs", 820)
render("workers", workers_body(), "workers", 520)
render("dlq", dlq_body(), "dlq", 520)
print("done")

# --- bonus: job detail drawer showing the retry story ---
def drawer_body():
    j=load("retryjob")
    attempts=""
    for e in j["executions"]:
        err=f'<br>↳ {esc(e["error"])}' if e.get("error") else ""
        host=f' on {esc(e["hostname"])}' if e.get("hostname") else ""
        dur=f'({e["duration_ms"]}ms)' if e.get("duration_ms") is not None else ""
        attempts+=f'<div class="attempt {e["status"]}">attempt {e["attempt_number"]} — {e["status"]} {dur}{host}{err}</div>'
    logs=""
    for l in j["logs"]:
        logs+=f'<div class="log-line"><span class="lvl-{l["level"]}">[{l["level"]}]</span> {t(l["created_at"])} — {esc(l["message"])}</div>'
    return f"""<div class="drawer" style="position:relative;width:520px;max-width:100%;border:1px solid #2c3644;border-radius:6px">
      <div class="drawer-head"><h2>{esc(j['type'])} — {j['id'][:8]}</h2><button class="btn btn-ghost">✕</button></div>
      <div class="kv">
        <span class="k">status</span><span><span class="status {j['status']}">{j['status']}</span></span>
        <span class="k">queue</span><span>{esc(j['queue_name'])}</span>
        <span class="k">attempts</span><span>{j['attempts']} / {j['max_attempts']}</span>
        <span class="k">run at</span><span>{t(j['run_at'])}</span>
        <span class="k">finished</span><span>{t(j.get('completed_at'))}</span>
      </div>
      <h3>Payload</h3><pre class="payload">{esc(json.dumps(j['payload'],indent=2))}</pre>
      <h3>Attempts</h3>{attempts}
      <h3>Logs</h3>{logs}</div>"""

def render_drawer():
    body=drawer_body()
    hp=OUT/"drawer.html"
    hp.write_text(f"""<!DOCTYPE html><html><head><meta charset="utf-8"><style>{CSS}
      body{{background:#12161d;padding:24px}}</style></head><body>
      <div id="app-view">{body}</div></body></html>""")
    subprocess.run(["wkhtmltoimage","--width","580","--enable-local-file-access",
                    "--quality","92",str(hp),str(OUT/"drawer.png")],check=True,
                   stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    print("  ✓ drawer.png")

render_drawer()
