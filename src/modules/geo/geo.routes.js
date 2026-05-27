import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './geo.controller.js';

const router = Router();

// 60 req/min per user — generous for the LocationPicker's typing + drag loop,
// tight enough to keep our MapTiler quota safe from a buggy client. The
// reverse + forward endpoints share a single bucket: a panning user fires
// both, so splitting buckets would just hide the real pressure.
const geoLimiter = rateLimit({
  keyFn: (req) => `geo:${req.user._id}`,
  limit: 60,
  windowSec: 60,
});

router.get('/search', authenticate, geoLimiter, ctrl.search);
router.get('/reverse', authenticate, geoLimiter, ctrl.reverse);

export default router;
