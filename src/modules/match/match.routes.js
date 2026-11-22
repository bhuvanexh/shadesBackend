import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './match.controller.js';
import { prioritiesSchema } from '../../validation/matchSchema.js';

// Matching (spec §6). Needs an account with a filled shade; the service enforces it.
const router = Router();

router.post(
  '/priorities',
  authenticate,
  rateLimit({ keyFn: (req) => `match_priorities:${req.user._id}`, limit: 60, windowSec: 60 }),
  validate(prioritiesSchema),
  ctrl.getPriorities,
);
router.get('/:userId', authenticate, ctrl.getMatch);

export default router;
