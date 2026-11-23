import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './interlinked.controller.js';

// The Interlinked test (spec §11.2), behind FEATURE_INTERLINKED_TEST (mounted with requireFeature).
const router = Router();

router.post('/', authenticate, ctrl.create);
router.get('/results/:slug', ctrl.result);
router.get('/:code', optionalAuthenticate, ctrl.get);
router.post(
  '/:code/take',
  authenticate,
  rateLimit({ keyFn: (req) => `interlinked_take:${req.user._id}`, limit: 20, windowSec: 60 }),
  ctrl.take,
);

export default router;
