#!/usr/bin/env python3
"""Generate an ER diagram SVG for the schema."""
import subprocess

# entity: (x, y, title, [(col, is_key)])
E = {
  "users": (40, 40, "users", [("id PK",1),("email UQ",0),("password_hash",0),("name",0)]),
  "organizations": (40, 200, "organizations", [("id PK",1),("name",0)]),
  "organization_members": (40, 330, "organization_members", [("org_id FK",1),("user_id FK",1),("role",0)]),
  "projects": (330, 200, "projects", [("id PK",1),("org_id FK",0),("name",0),("api_key UQ",0)]),
  "retry_policies": (330, 40, "retry_policies", [("id PK",1),("strategy",0),("base_delay_ms",0),("max_retries",0),("jitter",0)]),
  "queues": (620, 200, "queues", [("id PK",1),("project_id FK",0),("name",0),("priority",0),("max_concurrency",0),("retry_policy_id FK",0),("is_paused",0)]),
  "scheduled_jobs": (620, 430, "scheduled_jobs", [("id PK",1),("queue_id FK",0),("cron_expression",0),("next_run_at",0),("job_payload",0)]),
  "jobs": (910, 200, "jobs", [("id PK",1),("queue_id FK",0),("type",0),("payload",0),("status",0),("run_at",0),("attempts",0),("claimed_by FK",0),("idempotency_key",0)]),
  "workers": (910, 40, "workers", [("id PK",1),("hostname",0),("status",0),("last_heartbeat_at",0)]),
  "job_executions": (1210, 40, "job_executions", [("id PK",1),("job_id FK",0),("attempt_number",0),("worker_id FK",0),("status",0),("duration_ms",0)]),
  "job_logs": (1210, 260, "job_logs", [("id PK",1),("job_id FK",0),("execution_id FK",0),("level",0),("message",0)]),
  "worker_heartbeats": (910, 440, "worker_heartbeats", [("id PK",1),("worker_id FK",0),("active_jobs",0),("memory_mb",0)]),
  "dead_letter_jobs": (1210, 460, "dead_letter_jobs", [("id PK",1),("original_job_id FK",0),("queue_id FK",0),("failure_reason",0),("attempts_made",0)]),
}

# relationships: (from_entity, to_entity)  from has FK -> to
R = [
  ("organization_members","users"),("organization_members","organizations"),
  ("projects","organizations"),("queues","projects"),("queues","retry_policies"),
  ("jobs","queues"),("jobs","workers"),("scheduled_jobs","queues"),
  ("job_executions","jobs"),("job_executions","workers"),
  ("job_logs","jobs"),("job_logs","job_executions"),
  ("worker_heartbeats","workers"),("dead_letter_jobs","jobs"),("dead_letter_jobs","queues"),
]

ROW_H = 19; HEAD_H = 26; W = 172
def box_h(cols): return HEAD_H + len(cols)*ROW_H + 6
def center(name):
    x,y,_,cols = E[name]; return (x + W/2, y + box_h(cols)/2)

parts = ['<rect width="1420" height="620" fill="#12161d"/>',
         '<text x="30" y="26" font-size="13" fill="#f5a524" font-family="system-ui">CONVEYOR — entity relationships</text>']

# edges first (behind boxes)
for a,b in R:
    ax,ay = center(a); bx,by = center(b)
    parts.append(f'<line x1="{ax:.0f}" y1="{ay:.0f}" x2="{bx:.0f}" y2="{by:.0f}" '
                 f'stroke="#33404f" stroke-width="1.3"/>')

# boxes
for name,(x,y,title,cols) in E.items():
    h = box_h(cols)
    parts.append(f'<rect x="{x}" y="{y}" width="{W}" height="{h}" rx="6" '
                 f'fill="#1a2029" stroke="#2c3644" stroke-width="1.5"/>')
    parts.append(f'<rect x="{x}" y="{y}" width="{W}" height="{HEAD_H}" rx="6" fill="#202834"/>')
    parts.append(f'<rect x="{x}" y="{y+HEAD_H-6}" width="{W}" height="6" fill="#202834"/>')
    parts.append(f'<text x="{x+10}" y="{y+18}" font-size="12.5" font-weight="700" '
                 f'fill="#f5a524" font-family="system-ui">{title}</text>')
    for i,(col,key) in enumerate(cols):
        cy = y + HEAD_H + i*ROW_H + 14
        color = "#d7dde6" if key else "#9aa6b4"
        weight = "600" if key else "400"
        parts.append(f'<text x="{x+10}" y="{cy}" font-size="11" fill="{color}" '
                     f'font-weight="{weight}" font-family="ui-monospace,monospace">{col}</text>')

svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1420 620">'
       + "".join(parts) + '</svg>')
open("docs/er-diagram.svg","w").write(svg)
subprocess.run(["wkhtmltoimage","--width","1600","--quality","95",
                "--enable-local-file-access","docs/er-diagram.svg","/tmp/shots/er.png"],
               check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
print("  ✓ er.png")
