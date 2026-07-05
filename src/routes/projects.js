import { Router } from 'express';
import { z } from 'zod';
import * as projects from '../services/projectService.js';
import * as queues from '../services/queueService.js';
import { validate } from '../middleware/validate.js';

const router = Router();

router.get('/orgs', async (req, res, next) => {
  try { res.json(await projects.listOrgs(req.user.id)); } catch (e) { next(e); }
});

router.get('/projects', async (req, res, next) => {
  try { res.json(await projects.listProjects(req.user.id)); } catch (e) { next(e); }
});

const createProjectSchema = z.object({ org_id: z.string().uuid(), name: z.string().min(1) });
router.post('/projects', validate(createProjectSchema), async (req, res, next) => {
  try {
    res.status(201).json(await projects.createProject(req.user.id, req.body.org_id, req.body.name));
  } catch (e) { next(e); }
});

router.delete('/projects/:id', async (req, res, next) => {
  try { await projects.deleteProject(req.user.id, req.params.id); res.status(204).end(); }
  catch (e) { next(e); }
});

// --- queues under a project ---
const retryPolicySchema = z.object({
  name: z.string().optional(),
  strategy: z.enum(['fixed', 'linear', 'exponential']),
  base_delay_ms: z.number().int().min(0).default(1000),
  max_delay_ms: z.number().int().min(0).default(60000),
  max_retries: z.number().int().min(0).default(3),
  jitter: z.boolean().optional(),
});
const createQueueSchema = z.object({
  name: z.string().min(1),
  priority: z.number().int().optional(),
  max_concurrency: z.number().int().min(1).max(1000).optional(),
  retry_policy: retryPolicySchema.optional(),
});
router.post('/projects/:id/queues', validate(createQueueSchema), async (req, res, next) => {
  try {
    res.status(201).json(await queues.createQueue(req.user.id, req.params.id, req.body));
  } catch (e) { next(e); }
});
router.get('/projects/:id/queues', async (req, res, next) => {
  try { res.json(await queues.listQueues(req.user.id, req.params.id)); } catch (e) { next(e); }
});

export default router;
