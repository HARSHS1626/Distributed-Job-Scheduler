import { Router } from 'express';
import { z } from 'zod';
import * as auth from '../services/authService.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, 'password must be at least 8 characters'),
  name: z.string().min(1),
  orgName: z.string().min(1).optional(),
});
const loginSchema = z.object({ email: z.string().email(), password: z.string() });

router.post('/register', validate(registerSchema), async (req, res, next) => {
  try { res.status(201).json(await auth.register(req.body)); } catch (e) { next(e); }
});
router.post('/login', validate(loginSchema), async (req, res, next) => {
  try { res.json(await auth.login(req.body)); } catch (e) { next(e); }
});
router.get('/me', requireAuth, async (req, res, next) => {
  try { res.json(await auth.me(req.user.id)); } catch (e) { next(e); }
});

export default router;
