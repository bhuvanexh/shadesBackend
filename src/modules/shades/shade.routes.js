import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './shade.controller.js';
import {
  catalogPopularSchema,
  catalogSearchSchema,
  saveShadeSchema,
} from '../../validation/shadeSchema.js';

// GET /api/v1/shades — shade and list definitions (public).
export const shadeRoutes = Router();
shadeRoutes.get('/', ctrl.listDefinitions);

// GET /api/v1/catalog/search?kind=&q=[&source=local|live] — autocomplete for shade lists.
// Local search is cheap and runs on every keystroke, so it gets a wider limit than searches that
// can reach a provider. No account needed (Phase 56): people search while they make their room, before
// there is one; the limit is then per address.
export const catalogRoutes = Router();
const liveSearchLimit = rateLimit({
  keyFn: (req) => `catalog_search:${req.user?._id || req.ip}`,
  limit: 60,
  windowSec: 60,
});
const localSearchLimit = rateLimit({
  keyFn: (req) => `catalog_search_local:${req.user?._id || req.ip}`,
  limit: 240,
  windowSec: 60,
});
catalogRoutes.get(
  '/search',
  optionalAuthenticate,
  (req, res, next) =>
    (req.query.source === 'local' ? localSearchLimit : liveSearchLimit)(req, res, next),
  validate(catalogSearchSchema, 'query'),
  ctrl.searchCatalogItems,
);
// GET /api/v1/catalog/popular?kind= — "Popular on Shades" before typing.
catalogRoutes.get(
  '/popular',
  authenticate,
  localSearchLimit,
  validate(catalogPopularSchema, 'query'),
  ctrl.popularCatalogItems,
);

// /api/v1/users/me/shades — the signed-in user's own shades.
export const myShadeRoutes = Router();
myShadeRoutes.get('/', authenticate, ctrl.getMyShades);
myShadeRoutes.put(
  '/:shade',
  authenticate,
  rateLimit({ keyFn: (req) => `shade_save:${req.user._id}`, limit: 30, windowSec: 60 }),
  validate(saveShadeSchema),
  ctrl.saveShade,
);
myShadeRoutes.delete('/:shade', authenticate, ctrl.deleteShade);
// The welcome box after the first shade (Phase 36): shared pick, taste line, best matches.
myShadeRoutes.get(
  '/:shade/welcome',
  authenticate,
  rateLimit({ keyFn: (req) => `shade_welcome:${req.user._id}`, limit: 20, windowSec: 60 }),
  ctrl.getWelcome,
);

export default shadeRoutes;
