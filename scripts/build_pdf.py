#!/usr/bin/env python3
"""Build the submission PDF report for Conveyor."""
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Image, PageBreak,
                                Table, TableStyle, HRFlowable, KeepTogether)
from PIL import Image as PILImage

A = "/tmp/pdf_assets"
OUT = "/mnt/user-data/outputs/Conveyor_Job_Scheduler_Report.pdf"
GITHUB = "https://github.com/YOUR_USERNAME/conveyor-job-scheduler"  # <-- replace before submitting

# palette
INK = colors.HexColor("#1a2029")
MUTE = colors.HexColor("#5b6675")
SIGNAL = colors.HexColor("#c9821a")
LINE = colors.HexColor("#d5dbe2")
OKC = colors.HexColor("#2f9e6b")
BADC = colors.HexColor("#d0574f")
CODEBG = colors.HexColor("#12161d")
CODEFG = colors.HexColor("#d7dde6")

ss = getSampleStyleSheet()
def style(name, **kw):
    kw.setdefault("parent", ss["Normal"])
    return ParagraphStyle(name, **kw)

body = style("body", fontName="Helvetica", fontSize=10, leading=15, textColor=INK, spaceAfter=7)
h1 = style("h1", fontName="Helvetica-Bold", fontSize=17, leading=21, textColor=INK, spaceBefore=6, spaceAfter=4)
h2 = style("h2", fontName="Helvetica-Bold", fontSize=12.5, leading=16, textColor=SIGNAL, spaceBefore=13, spaceAfter=4)
eyebrow = style("eyebrow", fontName="Helvetica-Bold", fontSize=8, leading=11, textColor=MUTE, spaceAfter=2)
caption = style("caption", fontName="Helvetica-Oblique", fontSize=8.5, leading=11, textColor=MUTE,
                alignment=TA_CENTER, spaceBefore=3, spaceAfter=6)
code = style("code", fontName="Courier", fontSize=7.7, leading=10.5, textColor=CODEFG,
             backColor=CODEBG, borderPadding=(8,8,8,8), spaceBefore=3, spaceAfter=8)
bullet = style("bullet", parent=body, leftIndent=12, bulletIndent=2, spaceAfter=3)

def img(path, max_w=170*mm, max_h=225*mm):
    w, h = PILImage.open(path).size
    r = min(max_w / w, max_h / h)
    return Image(path, width=w*r, height=h*r)

def chip(text, color):
    t = Table([[Paragraph(f'<font color="white"><b>{text}</b></font>', body)]],
              colWidths=[len(text)*5.2+16])
    t.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,-1),color),("TOPPADDING",(0,0),(-1,-1),2),
                           ("BOTTOMPADDING",(0,0),(-1,-1),2),("LEFTPADDING",(0,0),(-1,-1),6),
                           ("ROUNDEDCORNERS",[3,3,3,3])]))
    return t

story = []

# ---------- COVER ----------
story.append(Spacer(1, 40*mm))
story.append(Paragraph("▮▮▮", style("mark", fontName="Courier-Bold", fontSize=22,
             textColor=SIGNAL, alignment=TA_CENTER, spaceAfter=6)))
story.append(Paragraph("CONVEYOR", style("t", fontName="Helvetica-Bold", fontSize=38,
             leading=42, textColor=INK, alignment=TA_CENTER, spaceAfter=6)))
story.append(Paragraph("A Distributed Job Scheduler &amp; Worker System",
             style("st", fontName="Helvetica", fontSize=14, textColor=MUTE,
                   alignment=TA_CENTER, spaceAfter=28)))
story.append(HRFlowable(width="40%", thickness=2, color=SIGNAL, spaceAfter=28))
meta = [
    ["Submitted by", "________________________"],
    ["Repository", GITHUB],
    ["Stack", "Node.js · Express · PostgreSQL · Docker"],
    ["Date", "July 2026"],
]
mt = Table(meta, colWidths=[38*mm, 110*mm], hAlign="CENTER")
mt.setStyle(TableStyle([
    ("FONTNAME",(0,0),(0,-1),"Helvetica-Bold"),("FONTNAME",(1,0),(1,-1),"Helvetica"),
    ("FONTSIZE",(0,0),(-1,-1),9.5),("TEXTCOLOR",(0,0),(0,-1),MUTE),("TEXTCOLOR",(1,0),(1,-1),INK),
    ("TOPPADDING",(0,0),(-1,-1),4),("BOTTOMPADDING",(0,0),(-1,-1),4),
    ("LINEBELOW",(0,0),(-1,-2),0.4,LINE),
    ("TEXTCOLOR",(1,1),(1,1),SIGNAL),
]))
story.append(mt)
story.append(Spacer(1, 20*mm))
story.append(Paragraph("Jobs submitted over REST, claimed atomically by scalable workers, "
    "retried with backoff, dead-lettered when exhausted, and observed live — with "
    "PostgreSQL as the single source of truth.",
    style("tag", fontName="Helvetica-Oblique", fontSize=10, textColor=MUTE,
          alignment=TA_CENTER, leftIndent=30, rightIndent=30)))
story.append(PageBreak())

# ---------- 1. EXECUTIVE SUMMARY ----------
story.append(Paragraph("Overview", eyebrow))
story.append(Paragraph("Executive Summary", h1))
story.append(HRFlowable(width="100%", thickness=1, color=LINE, spaceAfter=10))
story.append(Paragraph(
    "Conveyor is a production-inspired distributed job scheduler. Clients submit jobs over a "
    "REST API into priority queues; a pool of stateless workers claims them atomically, executes "
    "them concurrently, and retries failures with configurable backoff before moving exhausted "
    "jobs to a dead-letter queue. A web dashboard shows the whole system in motion.", body))
story.append(Paragraph(
    "The design goal was correctness under concurrency, not feature count. The centerpiece is an "
    "atomic claiming query built on <b>PostgreSQL's FOR UPDATE SKIP LOCKED</b>, which guarantees "
    "that no job is ever executed by two workers — a property proven by the test suite under "
    "concurrent load. PostgreSQL is used as both the datastore and the queue, so job state, "
    "execution history, and configuration are always transactionally consistent.", body))

story.append(Paragraph("What it does", h2))
for b in [
    "<b>Five job kinds</b> — immediate, delayed, scheduled (run-at), recurring (cron), and transactional batches.",
    "<b>Reliable execution</b> — fixed / linear / exponential backoff with jitter, a per-attempt execution history, per-job timeouts, and a dead-letter queue with one-click replay.",
    "<b>Distributed workers</b> — stateless and horizontally scalable; atomic claiming means running more workers needs zero coordination.",
    "<b>Operational safety</b> — worker heartbeats, automatic reaping of dead workers with job requeue, per-queue concurrency limits and pause/resume, idempotency keys, and graceful shutdown.",
    "<b>Live dashboard</b> — throughput chart, queue control, a filterable job explorer with per-job attempt timelines and logs, worker health, and DLQ management.",
]:
    story.append(Paragraph(b, bullet, bulletText="•"))

story.append(Paragraph("Rubric map", h2))
rows = [["Area", "Where it's addressed"],
    ["Architecture", "§2 — layered services, Postgres-as-queue, scheduler leadership"],
    ["Database design", "§3 — 3NF schema, partial indexes, cascades, state as CHECK"],
    ["Backend quality", "§2, §5 — service layer, validation, error envelope, authz chain"],
    ["Reliability / concurrency", "§4 — atomic claim, retries, DLQ, reaper, graceful drain"],
    ["Frontend", "§6 — live dashboard screenshots"],
    ["API design", "§5 — REST reference and conventions"],
    ["Testing", "§7 — concurrency, retry, lifecycle, and API tests"],
]
t = Table(rows, colWidths=[45*mm, 123*mm])
t.setStyle(TableStyle([
    ("BACKGROUND",(0,0),(-1,0),INK),("TEXTCOLOR",(0,0),(-1,0),colors.white),
    ("FONTNAME",(0,0),(-1,0),"Helvetica-Bold"),("FONTNAME",(0,1),(0,-1),"Helvetica-Bold"),
    ("FONTSIZE",(0,0),(-1,-1),9),("TEXTCOLOR",(0,1),(0,-1),SIGNAL),
    ("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white, colors.HexColor("#f4f6f8")]),
    ("GRID",(0,0),(-1,-1),0.4,LINE),("TOPPADDING",(0,0),(-1,-1),5),("BOTTOMPADDING",(0,0),(-1,-1),5),
    ("LEFTPADDING",(0,0),(-1,-1),8),("VALIGN",(0,0),(-1,-1),"MIDDLE"),
]))
story.append(t)
story.append(PageBreak())

# ---------- 2. ARCHITECTURE ----------
story.append(Paragraph("System", eyebrow))
story.append(Paragraph("Architecture", h1))
story.append(HRFlowable(width="100%", thickness=1, color=LINE, spaceAfter=10))
story.append(img(f"{A}/architecture.png", max_h=115*mm))
story.append(Paragraph("Components and data flow. Solid lines are the request path; "
    "amber dashed lines are worker and scheduler activity against the database.", caption))
story.append(Paragraph(
    "<b>REST API (Express).</b> Authentication, org/project/queue CRUD, job submission, and the "
    "dashboard's read endpoints. Requests flow through thin routes → zod validation → a service "
    "layer holding all business logic → a shared connection pool. The service layer is pure and "
    "unit-testable without HTTP. A uniform error envelope and structured JSON logs are middleware.", body))
story.append(Paragraph(
    "<b>Scheduler loop.</b> Runs inside the API on a one-second tick, guarded by a Postgres "
    "advisory lock so that under replication exactly one instance is the leader. It promotes due "
    "delayed jobs, materializes cron schedules into concrete jobs, and reaps workers that stopped "
    "heartbeating — requeuing their in-flight jobs.", body))
story.append(Paragraph(
    "<b>Workers.</b> Stateless processes; run as many as needed. Each registers itself, heartbeats "
    "every five seconds, and loops: claim up to its remaining capacity, execute concurrently, sleep "
    "when idle. On SIGTERM it drains gracefully — stops claiming, finishes in-flight work within a "
    "grace window, requeues the rest, and marks itself offline.", body))
story.append(Paragraph(
    "<b>PostgreSQL.</b> The single source of truth and the queue itself: jobs, recurring schedules, "
    "per-attempt executions, logs, workers and heartbeats, and the dead-letter queue.", body))
story.append(PageBreak())

# ---------- 3. DATABASE ----------
story.append(Paragraph("Data", eyebrow))
story.append(Paragraph("Database Design", h1))
story.append(HRFlowable(width="100%", thickness=1, color=LINE, spaceAfter=10))
story.append(img(f"{A}/er.png", max_h=95*mm))
story.append(Paragraph("Entity-relationship overview. The ownership chain runs left to right: "
    "users and organizations, through projects and queues, to jobs and their execution records.", caption))
story.append(Paragraph(
    "The schema is third-normal-form; <font face='Courier' size=8>jsonb</font> is reserved for "
    "genuinely schema-less fields (job payloads, cron templates). Multi-tenancy is modelled with a "
    "user↔organization junction table, and every downstream resource hangs off an organization, so "
    "authorization is a matter of walking foreign keys.", body))
story.append(Paragraph("Indexing the hot path", h2))
story.append(Paragraph(
    "Job claiming is the most frequent query, so its index is <b>partial</b> — completed and dead "
    "jobs (the bulk of the table over time) are excluded, keeping it small and the claim scan fast:", body))
story.append(Paragraph(
    "CREATE INDEX idx_jobs_claimable ON jobs (queue_id, priority DESC, run_at)<br/>"
    "&nbsp;&nbsp;WHERE status IN ('queued', 'scheduled');", code))
story.append(Paragraph(
    "Further partial indexes cover active-job counting and online workers. Append-heavy tables "
    "(executions, logs, heartbeats) use <font face='Courier' size=8>BIGSERIAL</font> keys for index "
    "locality, while distributed-safe entities (jobs, workers) use UUIDs.", body))
story.append(Paragraph("Integrity", h2))
for b in [
    "Deleting a project cascades to queues → jobs → executions and logs.",
    "Job status is a CHECK constraint, so the state machine is enforced in the database.",
    "Idempotency is a partial UNIQUE index on (queue_id, idempotency_key).",
    "Dead-letter rows keep their audit value via ON DELETE SET NULL on the source job.",
]:
    story.append(Paragraph(b, bullet, bulletText="•"))
story.append(PageBreak())

# ---------- 4. RELIABILITY & CONCURRENCY ----------
story.append(Paragraph("The core", eyebrow))
story.append(Paragraph("Reliability &amp; Concurrency", h1))
story.append(HRFlowable(width="100%", thickness=1, color=LINE, spaceAfter=10))
story.append(Paragraph(
    "This is the heart of the system: guaranteeing that under any number of concurrent workers, "
    "every job runs exactly once, failures recover predictably, and a crashed worker never strands "
    "work.", body))
story.append(Paragraph("Atomic claiming", h2))
story.append(Paragraph(
    "Workers claim jobs with a single <font face='Courier' size=8>UPDATE ... FROM (SELECT ... FOR "
    "UPDATE SKIP LOCKED)</font> statement. The row lock gives mutual exclusion (no two workers get "
    "the same job); SKIP LOCKED means workers skip each other's locked rows instead of blocking. "
    "Because it is one statement, there is no window where a job is selected but not yet claimed.", body))
story.append(Paragraph(
    "WITH ranked AS (<br/>"
    "&nbsp;&nbsp;SELECT j.id, row_number() OVER (PARTITION BY j.queue_id<br/>"
    "&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;ORDER BY j.priority DESC, j.run_at) AS rn<br/>"
    "&nbsp;&nbsp;FROM jobs j JOIN queues q ON q.id = j.queue_id<br/>"
    "&nbsp;&nbsp;WHERE j.status='queued' AND j.run_at &lt;= now() AND NOT q.is_paused),<br/>"
    "candidate AS (<br/>"
    "&nbsp;&nbsp;SELECT j.id FROM jobs j JOIN queues q ON q.id=j.queue_id<br/>"
    "&nbsp;&nbsp;JOIN ranked r ON r.id=j.id<br/>"
    "&nbsp;&nbsp;WHERE j.status='queued' AND j.run_at&lt;=now() AND NOT q.is_paused<br/>"
    "&nbsp;&nbsp;&nbsp;&nbsp;AND r.rn + (active count in queue) &lt;= q.max_concurrency<br/>"
    "&nbsp;&nbsp;ORDER BY q.priority DESC, j.priority DESC, j.run_at<br/>"
    "&nbsp;&nbsp;LIMIT $1 FOR UPDATE OF j, q SKIP LOCKED)<br/>"
    "UPDATE jobs SET status='claimed', claimed_by=$2, attempts=attempts+1<br/>"
    "FROM candidate WHERE jobs.id = candidate.id RETURNING jobs.*;", code))
story.append(Paragraph(
    "Two subtleties make it correct. First, per-queue concurrency is enforced <i>inside</i> the "
    "claim with a window rank — a naive <font face='Courier' size=8>active &lt; max</font> filter "
    "would let one worker exceed the limit in a single batch, since the batch's own claims aren't "
    "yet visible to its snapshot. Second, the guard conditions are <i>repeated</i> at the locking "
    "level: under READ COMMITTED, Postgres re-checks only the locking scan's WHERE against the "
    "latest row version (EvalPlanQual), so conditions hidden in a CTE aren't re-verified. Both "
    "issues were caught by the concurrency test and fixed.", body))

story.append(KeepTogether([
    Paragraph("Job lifecycle", h2),
    img(f"{A}/lifecycle.png", max_h=88*mm),
    Paragraph("Every state transition, including the retry loop, DLQ path, and reaper requeue.", caption),
]))
story.append(Paragraph("Retries, dead-lettering, and recovery", h2))
for b in [
    "<b>Backoff</b> — fixed, linear, or exponential, each capped and optionally jittered by [0.5×, 1.0×] to avoid thundering herds. Computed from the attempt number.",
    "<b>Dead-letter queue</b> — once attempts are exhausted, the failure transition (mark dead + insert the audit row) runs in one transaction, so a job is never half-moved. Entries are replayable.",
    "<b>Stale-worker reaping</b> — the scheduler marks workers offline after a missed-heartbeat threshold and requeues their in-flight jobs. Attempts are preserved, so a crash-looping job still reaches the DLQ rather than retrying forever.",
    "<b>Graceful shutdown</b> — on SIGTERM a worker stops claiming, drains within a grace window, then requeues anything unfinished.",
]:
    story.append(Paragraph(b, bullet, bulletText="•"))
story.append(Spacer(1,4))
story.append(img(f"{A}/drawer.png", max_h=95*mm))
story.append(Paragraph("A job that failed twice then succeeded — the per-attempt timeline and "
    "backoff timings (427ms, 784ms) captured live in the dashboard.", caption))
story.append(PageBreak())

# ---------- 5. API ----------
story.append(Paragraph("Interface", eyebrow))
story.append(Paragraph("API Design", h1))
story.append(HRFlowable(width="100%", thickness=1, color=LINE, spaceAfter=10))
story.append(Paragraph(
    "A REST API with JWT bearer auth on all resource routes. Errors use a single envelope "
    "(<font face='Courier' size=8>{ error: { code, message, details } }</font>); lists are "
    "paginated and return <font face='Courier' size=8>{ data, page, limit, total }</font>; request "
    "bodies are validated with zod. Every resource query is scoped to the caller through the "
    "ownership chain, and foreign resources return 404 rather than 403 so their existence isn't "
    "leaked.", body))
api_rows = [
    ["Method", "Endpoint", "Purpose"],
    ["POST", "/api/auth/register · /login", "create account / obtain JWT"],
    ["POST", "/api/projects/:id/queues", "create a queue with a retry policy"],
    ["POST", "/api/queues/:id/pause · /resume", "flow control"],
    ["POST", "/api/queues/:id/jobs", "submit immediate / delayed / scheduled job"],
    ["POST", "/api/queues/:id/jobs/batch", "transactional batch submit"],
    ["POST", "/api/queues/:id/schedules", "recurring (cron) definition"],
    ["GET", "/api/jobs?status=&queue_id=", "filter + paginate jobs"],
    ["GET", "/api/jobs/:id", "job with executions + logs"],
    ["POST", "/api/jobs/:id/retry · /cancel", "job actions"],
    ["GET", "/api/dlq · POST /api/dlq/:id/replay", "dead-letter management"],
    ["GET", "/api/workers", "worker health + active jobs"],
    ["GET", "/api/metrics/overview", "dashboard totals + throughput series"],
]
t = Table(api_rows, colWidths=[18*mm, 78*mm, 72*mm])
t.setStyle(TableStyle([
    ("BACKGROUND",(0,0),(-1,0),INK),("TEXTCOLOR",(0,0),(-1,0),colors.white),
    ("FONTNAME",(0,0),(-1,0),"Helvetica-Bold"),("FONTNAME",(0,1),(1,-1),"Courier"),
    ("FONTNAME",(2,1),(2,-1),"Helvetica"),("FONTSIZE",(0,0),(-1,-1),8.2),
    ("TEXTCOLOR",(0,1),(0,-1),OKC),("TEXTCOLOR",(1,1),(1,-1),INK),
    ("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white, colors.HexColor("#f4f6f8")]),
    ("GRID",(0,0),(-1,-1),0.4,LINE),("TOPPADDING",(0,0),(-1,-1),4),("BOTTOMPADDING",(0,0),(-1,-1),4),
    ("LEFTPADDING",(0,0),(-1,-1),6),("VALIGN",(0,0),(-1,-1),"MIDDLE"),
]))
story.append(t)
story.append(Paragraph("Sample handlers ship with the system: <font face='Courier' size=8>sleep, "
    "compute_sum, http_call, send_email</font>, plus <font face='Courier' size=8>fail_n_times</font> "
    "and <font face='Courier' size=8>always_fail</font> for demonstrating retries and the DLQ.", 
    style("body2", parent=body, spaceBefore=8)))
story.append(PageBreak())

# ---------- 6. FRONTEND ----------
story.append(Paragraph("Console", eyebrow))
story.append(Paragraph("Dashboard", h1))
story.append(HRFlowable(width="100%", thickness=1, color=LINE, spaceAfter=10))
story.append(Paragraph(
    "A dependency-free single page served by the API, polling every 2.5 seconds. The pipeline strip "
    "across the top shows jobs flowing from queued to completed in real time.", body))
story.append(img(f"{A}/overview.png", max_h=110*mm))
story.append(Paragraph("Overview — live totals, throughput over the last 15 minutes (completed vs "
    "failed attempts), and worker count.", caption))
story.append(img(f"{A}/jobs.png", max_h=120*mm))
story.append(Paragraph("Job explorer — filter by status and queue; each row opens a detail drawer "
    "with the attempt timeline, logs, and retry / cancel actions.", caption))
story.append(PageBreak())
story.append(img(f"{A}/queues.png", max_h=78*mm))
story.append(Paragraph("Queues — priority, concurrency, retry policy, per-status counts, and "
    "pause / resume control.", caption))
story.append(Spacer(1, 3))
tbl = Table([[img(f"{A}/workers.png", max_w=82*mm, max_h=70*mm),
              img(f"{A}/dlq.png", max_w=82*mm, max_h=70*mm)]], colWidths=[85*mm, 85*mm])
tbl.setStyle(TableStyle([("VALIGN",(0,0),(-1,-1),"TOP"),("LEFTPADDING",(0,0),(-1,-1),0),
                         ("RIGHTPADDING",(0,0),(-1,-1),4)]))
story.append(tbl)
story.append(Paragraph("Workers — health dots driven by heartbeat age and active slots (left). "
    "Dead-letter queue — failure reason, attempts, and one-click replay (right).", caption))
story.append(PageBreak())

# ---------- 7. DESIGN DECISIONS + TESTING ----------
story.append(Paragraph("Rationale", eyebrow))
story.append(Paragraph("Design Decisions", h1))
story.append(HRFlowable(width="100%", thickness=1, color=LINE, spaceAfter=10))
decisions = [
    ("PostgreSQL as the queue", "One transactional source of truth — no broker-vs-DB consistency gap, everything survives restarts, one dependency. Trade-off: a dedicated broker sustains higher peak throughput, but the claim interface is small enough to move behind one later without touching business logic."),
    ("Scheduler co-located with the API", "Avoids a separate deployable while staying correct under replication via an advisory-lock leader election — distributed coordination with no ZooKeeper/etcd."),
    ("attempts counts tries, not retries", "It increments at claim time, so an interrupted attempt still counts; combined with the reaper preserving attempts, crash-looping jobs still terminate at the DLQ."),
    ("One row per attempt", "job_executions records every attempt, giving a full history and cheap metrics instead of mutating a single job row."),
    ("Polling dashboard, not WebSockets", "Simpler, reconnects trivially, and a few seconds of latency is fine for an operational console."),
    ("No ORM", "Hand-written SQL keeps the claim query, concurrency window, and partial indexes explicit and reviewable."),
]
for title, txt in decisions:
    story.append(Paragraph(f"<b>{title}.</b> {txt}", bullet, bulletText="›"))

story.append(Paragraph("Verification", eyebrow))
story.append(Paragraph("Testing", h2))
story.append(Paragraph(
    "Tests run against a real PostgreSQL database with the built-in "
    "<font face='Courier' size=8>node:test</font> runner. The suite targets graded behaviors "
    "rather than trivial coverage:", body))
test_rows = [
    ["Suite", "What it proves"],
    ["claiming", "1 job / 10 concurrent workers → exactly one claim; 100 jobs / 5 workers → zero duplicates; priority order; concurrency cap; pause; future-dating."],
    ["retry", "fixed / linear / exponential math, capping, jitter range; requeue with future run_at; DLQ transition with audit row."],
    ["lifecycle", "delayed-job promotion; stale-worker reaping requeues with attempts preserved; illegal status rejected by CHECK."],
    ["api", "auth required; validation; pagination shape; idempotency 409; batch atomicity; cross-tenant isolation."],
]
t = Table(test_rows, colWidths=[24*mm, 144*mm])
t.setStyle(TableStyle([
    ("BACKGROUND",(0,0),(-1,0),INK),("TEXTCOLOR",(0,0),(-1,0),colors.white),
    ("FONTNAME",(0,0),(-1,0),"Helvetica-Bold"),("FONTNAME",(0,1),(0,-1),"Courier-Bold"),
    ("FONTSIZE",(0,0),(-1,-1),8.5),("TEXTCOLOR",(0,1),(0,-1),SIGNAL),
    ("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white, colors.HexColor("#f4f6f8")]),
    ("GRID",(0,0),(-1,-1),0.4,LINE),("TOPPADDING",(0,0),(-1,-1),5),("BOTTOMPADDING",(0,0),(-1,-1),5),
    ("LEFTPADDING",(0,0),(-1,-1),7),("VALIGN",(0,0),(-1,-1),"MIDDLE"),
]))
story.append(t)

story.append(Paragraph("Running it", h2))
story.append(Paragraph(
    "docker compose up --build&nbsp;&nbsp;# Postgres + API + scheduler + 2 workers<br/>"
    "# then open http://localhost:3000<br/><br/>"
    "# or locally:<br/>"
    "npm install &amp;&amp; npm run migrate<br/>"
    "npm start&nbsp;&nbsp;# API + scheduler&nbsp;&nbsp;&nbsp;&nbsp;npm run worker&nbsp;&nbsp;# ×N<br/>"
    "npm test", code))
story.append(Spacer(1, 6))
story.append(HRFlowable(width="100%", thickness=1, color=LINE, spaceAfter=8))
story.append(Paragraph(f'Full source, setup instructions, and documentation: '
    f'<font color="#c9821a">{GITHUB}</font>',
    style("foot", parent=body, alignment=TA_CENTER, textColor=MUTE)))

def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(MUTE)
    if doc.page > 1:
        canvas.drawString(20*mm, 12*mm, "CONVEYOR — Distributed Job Scheduler")
        canvas.drawRightString(190*mm, 12*mm, f"{doc.page}")
    canvas.restoreState()

doc = SimpleDocTemplate(OUT, pagesize=A4,
    leftMargin=20*mm, rightMargin=20*mm, topMargin=18*mm, bottomMargin=18*mm,
    title="Conveyor — Distributed Job Scheduler", author="Conveyor")
doc.build(story, onFirstPage=footer, onLaterPages=footer)
print("PDF written:", OUT)
