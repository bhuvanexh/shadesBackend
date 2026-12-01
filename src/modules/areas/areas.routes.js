import { Router } from 'express';
import rateLimit from '../../middlewares/rateLimit.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import { loadAreas } from '../../services/geo/areas.js';
import { NCR_CITIES } from '../../models/Area.js';

// Our Delhi NCR areas (Phase 14), public: the location picker (before sign-up) and the venue form
// filter this list on the device. ~1,500 small records. Browsers must revalidate (ETag, so an
// unchanged list costs a 304): a long max-age once kept an empty list in browsers after a seed.
const router = Router();
const limiter = rateLimit({ keyFn: (req) => `areas:${req.ip}`, limit: 30, windowSec: 60 });

router.get(
  '/',
  limiter,
  asyncWrapper(async (req, res) => {
    const { list } = await loadAreas();
    res.set('Cache-Control', 'no-cache');
    res.json(
      new ApiResponse(200, {
        cities: Object.entries(NCR_CITIES).map(([key, name]) => ({ key, name })),
        // [key, label, parentKey, city, lng, lat]: compact, it's sent to every new visitor.
        areas: list.map((a) => [a.key, a.label, a.parentKey, a.city, a.lng, a.lat]),
        attribution: '© OpenStreetMap contributors, Overture Maps Foundation',
      }),
    );
  }),
);

export default router;
