import { Router } from 'express';
import * as jobs from '../services/jobService.js';
import * as workers from '../services/workerService.js';

const router = Router();

router.get('/dlq', async (req, res, next) => {
  try { res.json(await jobs.listDlq(req.user.id, req.query)); } catch (e) { next(e); }
});
router.post('/dlq/:id/replay', async (req, res, next) => {
  try { res.json(await jobs.replayDlq(req.user.id, req.params.id)); } catch (e) { next(e); }
});
router.get('/workers', async (req, res, next) => {
  try { res.json(await workers.listWorkers()); } catch (e) { next(e); }
});
router.get('/metrics/overview', async (req, res, next) => {
  try { res.json(await workers.metricsOverview()); } catch (e) { next(e); }
});

export default router;
