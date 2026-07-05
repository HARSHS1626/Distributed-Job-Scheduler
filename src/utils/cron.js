// Thin wrapper around croner so cron parsing lives in one place.
import { Cron } from 'croner';

export function nextCronRun(expression, timezone = 'UTC') {
  try {
    const cron = new Cron(expression, { timezone });
    return cron.nextRun();
  } catch {
    return null;
  }
}
