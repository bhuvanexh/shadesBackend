import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './shade.controller.js';

// fill-from-link is validated inside the controller (per-shade Joi schema),
// since the input shape differs per shade — cinema takes `{ username }` while
// books takes `{ url }`. See validation/shadeSchemas/index.js.

const router = Router();

router.get('/', authenticate, ctrl.listDefinitions);
router.get('/me', authenticate, ctrl.getMyShades);

// Spotify artist autocomplete for the Music fill form. 30 req/min per user;
// the backend caches each query for 1h in Redis (see shade.service.js).
// Declared BEFORE the parameterised /:shadeId routes so the literal `music`
// in the path doesn't get treated as a shadeId.
router.get(
  '/music/search-artists',
  authenticate,
  rateLimit({
    keyFn: (req) => `artist_search:${req.user._id}`,
    limit: 30,
    windowSec: 60,
  }),
  ctrl.searchArtists,
);

router.post('/:shadeId/fill', authenticate, ctrl.fillShade);
router.post('/:shadeId/fill-from-link', authenticate, ctrl.fillFromLink);
router.get('/:shadeId/analysis-status', authenticate, ctrl.getAnalysisStatus);
router.patch('/:shadeId', authenticate, ctrl.updateShade);
router.delete('/:shadeId', authenticate, ctrl.deleteShade);

export default router;
