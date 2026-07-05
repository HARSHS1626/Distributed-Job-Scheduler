// Heartbeats: the worker's liveness signal. The scheduler's reaper marks a
// worker offline (and requeues its jobs) when last_heartbeat_at goes stale.
import { pool } from '../src/db.js';
import { config } from '../src/config.js';

export function startHeartbeat(workerId, getActiveCount) {
  const beat = async () => {
    const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    await pool.query(
      `UPDATE workers SET last_heartbeat_at = now() WHERE id = $1`, [workerId]);
    await pool.query(
      `INSERT INTO worker_heartbeats (worker_id, active_jobs, memory_mb)
       VALUES ($1, $2, $3)`, [workerId, getActiveCount(), memMb]);
  };
  beat().catch(() => {});
  const timer = setInterval(() => beat().catch(() => {}), config.worker.heartbeatIntervalMs);
  return () => clearInterval(timer);
}
