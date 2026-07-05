// Tiny fixed-window in-memory rate limiter (bonus feature).
// Good enough per-instance; a multi-instance deployment would move the
// counter into Postgres or Redis.
const windows = new Map();

export function rateLimit({ windowMs = 60000, max = 300 } = {}) {
  return (req, res, next) => {
    const key = req.user?.id || req.ip;
    const now = Date.now();
    let w = windows.get(key);
    if (!w || now - w.start > windowMs) {
      w = { start: now, count: 0 };
      windows.set(key, w);
    }
    w.count += 1;
    res.set('X-RateLimit-Limit', String(max));
    res.set('X-RateLimit-Remaining', String(Math.max(0, max - w.count)));
    if (w.count > max) {
      return res.status(429).json({
        error: { code: 'rate_limited', message: 'too many requests, slow down' },
      });
    }
    next();
  };
}
