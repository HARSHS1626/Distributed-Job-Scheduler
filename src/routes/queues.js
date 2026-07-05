import { Router } from 'express';
import { z } from 'zod';
import * as queues from '../services/queueService.js';
import * as jobs from '../services/jobService.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  priority: z.number().int().optional(),
  max_concurrency: z.number().int().min(1).max(1000).optional(),
  is_paused: z.boolean().optional(),
});
router.patch('/:id', validate(patchSchema), async (req, res, next) => {
  try { res.json(await queues.updateQueue(req.user.id, req.params.id, req.body)); }
  catch (e) { next(e); }
});
router.post('/:id/pause', async (req, res, next) => {
  try { res.json(await queues.setPaused(req.user.id, req.params.id, true)); } catch (e) { next(e); }
});
router.post('/:id/resume', async (req, res, next) => {
  try { res.json(await queues.setPaused(req.user.id, req.params.id, false)); } catch (e) { next(e); }
});
router.delete('/:id', async (req, res, next) => {
  try { await queues.deleteQueue(req.user.id, req.params.id); res.status(204).end(); }
  catch (e) { next(e); }
});
router.get('/:id/stats', async (req, res, next) => {
  try { res.json(await queues.queueStats(req.user.id, req.params.id)); } catch (e) { next(e); }
});

// --- job submission ---
const jobSchema = z.object({
  type: z.string().min(1),
  payload: z.record(z.string(), z.any()).optional(),
  priority: z.number().int().optional(),
  delay_ms: z.number().int().min(0).optional(),
  run_at: z.string().optional(),
  max_attempts: z.number().int().min(1).max(50).optional(),
  timeout_ms: z.number().int().min(100).optional(),
  idempotency_key: z.string().optional(),
}).refine(j => !(j.delay_ms && j.run_at), {
  message: 'provide delay_ms or run_at, not both',
});
router.post('/:id/jobs', validate(jobSchema), async (req, res, next) => {
  try { res.status(201).json(await jobs.createJob(req.user.id, req.params.id, req.body)); }
  catch (e) { next(e); }
});

const batchSchema = z.object({ jobs: z.array(jobSchema).min(1).max(1000) });
router.post('/:id/jobs/batch', validate(batchSchema), async (req, res, next) => {
  try {
    const created = await jobs.createBatch(req.user.id, req.params.id, req.body.jobs);
    res.status(201).json({ created: created.length, jobs: created });
  } catch (e) { next(e); }
});

// --- recurring (cron) schedules ---
const scheduleSchema = z.object({
  name: z.string().min(1),
  cron: z.string().min(1),
  timezone: z.string().optional(),
  type: z.string().min(1),
  payload: z.record(z.string(), z.any()).optional(),
  max_attempts: z.number().int().min(1).optional(),
});
router.post('/:id/schedules', validate(scheduleSchema), async (req, res, next) => {
  try { res.status(201).json(await jobs.createSchedule(req.user.id, req.params.id, req.body)); }
  catch (e) { next(e); }
});
router.get('/:id/schedules', async (req, res, next) => {
  try { res.json(await jobs.listSchedules(req.user.id, req.params.id)); } catch (e) { next(e); }
});

export default router;
