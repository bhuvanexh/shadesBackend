import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './matching.controller.js';
import { AI_MATCH_LIMIT, AI_MATCH_WINDOW_SEC } from '../../constants/rateLimits.js';

const router = Router();

router.get('/usage', authenticate, ctrl.getUsage);

router.post(
  '/:shadeId',
  authenticate,
  rateLimit({
    keyFn: (req) => `match_usage:${req.user._id}:${req.params.shadeId}`,
    limit: AI_MATCH_LIMIT,
    windowSec: AI_MATCH_WINDOW_SEC,
  }),
  ctrl.runMatch,
);

export default router;
