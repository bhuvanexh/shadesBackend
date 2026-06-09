import { Router } from 'express';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './geo.controller.js';

const router = Router();

// PUBLIC — no `authenticate`. The LocationPicker runs on the Register page
// before any JWT exists, so these two endpoints must be callable without auth.
// Tradeoff: a public MapTiler proxy means anyone can burn quota — the per-IP
// rate limit below plus MapTiler's 100K/month free tier covers MVP.
//
// 60 req/min per IP — generous for the LocationPicker's typing + drag loop,
// tight enough to keep our MapTiler quota safe from a buggy client. Keyed by
// req.ip since there's no authenticated user at registration time. The
// reverse + forward endpoints share a single bucket: a panning user fires
// both, so splitting buckets would just hide the real pressure.
const geoLimiter = rateLimit({
  keyFn: (req) => `geo:${req.ip}`,
  limit: 60,
  windowSec: 60,
});

router.get('/search', geoLimiter, ctrl.search);
router.get('/reverse', geoLimiter, ctrl.reverse);

export default router;
