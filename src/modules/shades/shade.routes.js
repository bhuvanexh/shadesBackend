import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './shade.controller.js';
import { catalogSearchSchema, saveShadeSchema } from '../../validation/shadeSchema.js';

// GET /api/v1/shades — shade and list definitions (public).
export const shadeRoutes = Router();
shadeRoutes.get('/', ctrl.listDefinitions);

// GET /api/v1/catalog/search?kind=&q= — autocomplete for shade lists.
export const catalogRoutes = Router();
catalogRoutes.get(
  '/search',
  authenticate,
  rateLimit({ keyFn: (req) => `catalog_search:${req.user._id}`, limit: 60, windowSec: 60 }),
  validate(catalogSearchSchema, 'query'),
  ctrl.searchCatalogItems,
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

export default shadeRoutes;
