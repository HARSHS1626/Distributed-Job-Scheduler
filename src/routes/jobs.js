import { Router } from 'express';
import * as jobs from '../services/jobService.js';

const router = Router();

router.get('/', async (req, res, next) => {
  try { res.json(await jobs.listJobs(req.user.id, req.query)); } catch (e) { next(e); }
});
router.get('/:id', async (req, res, next) => {
  try { res.json(await jobs.getJob(req.user.id, req.params.id)); } catch (e) { next(e); }
});
router.post('/:id/retry', async (req, res, next) => {
  try { res.json(await jobs.retryJob(req.user.id, req.params.id)); } catch (e) { next(e); }
});
router.post('/:id/cancel', async (req, res, next) => {
  try { res.json(await jobs.cancelJob(req.user.id, req.params.id)); } catch (e) { next(e); }
});

export default router;
