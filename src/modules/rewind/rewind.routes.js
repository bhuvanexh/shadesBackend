import Joi from 'joi';
import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import {
  rewindAdminCardsQuery,
  rewindCardUpdateSchema,
  rewindIdParam,
  rewindLifeQuery,
  rewindMatchSchema,
  rewindPriceUpdateSchema,
  rewindReorderSchema,
  rewindStatusSchema,
  rewindYearParam,
} from '../../validation/rewindSchema.js';
import { visualUpdateSchema } from '../../services/rewind/visuals.js';

const rewindMediaParam = Joi.object({
  provider: Joi.string().valid('commons', 'giphy').required(),
});
const rewindMediaQuery = Joi.object({ q: Joi.string().trim().min(2).max(100).required() });
import * as rewind from './rewind.service.js';

// Rewind (Phase 40, spec §11.5). Reading is public and needs no account; changes are admin-only.
const router = Router();
const ok = (fn) => asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));
// Public reads change only when an admin approves something; a short shared cache is enough.
const cachedOk = (fn) =>
  asyncWrapper(async (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(new ApiResponse(200, await fn(req)));
  });
const isAdmin = [authenticate, requireAdmin];
const readLimit = rateLimit({ keyFn: (req) => `rewind:${req.ip}`, limit: 240, windowSec: 60 });

// Admin (before /:year so "admin" isn't read as a year)
router.get(
  '/admin/summary',
  isAdmin,
  ok(() => rewind.adminSummary()),
);
router.get(
  '/admin/cards',
  isAdmin,
  validate(rewindAdminCardsQuery, 'query'),
  ok((req) => rewind.adminCards(req.query)),
);
router.patch(
  '/admin/cards/:id',
  isAdmin,
  validate(rewindIdParam, 'params'),
  validate(rewindCardUpdateSchema),
  ok((req) => rewind.updateCard(req.params.id, req.body)),
);
router.post(
  '/admin/cards/:id/status',
  isAdmin,
  validate(rewindIdParam, 'params'),
  validate(rewindStatusSchema),
  ok((req) => rewind.setCardStatus(req.params.id, req.body.status, req.user._id)),
);
router.patch(
  '/admin/cards/:id/visual',
  isAdmin,
  validate(rewindIdParam, 'params'),
  validate(visualUpdateSchema),
  ok((req) => rewind.updateVisual(req.params.id, req.body)),
);
router.get(
  '/admin/media/:provider',
  isAdmin,
  validate(rewindMediaParam, 'params'),
  validate(rewindMediaQuery, 'query'),
  ok((req) => rewind.searchMedia(req.params.provider, req.query.q)),
);
router.post(
  '/admin/cards/:id/match',
  isAdmin,
  validate(rewindIdParam, 'params'),
  validate(rewindMatchSchema),
  ok((req) => rewind.setCardMatch(req.params.id, req.body)),
);
router.post(
  '/admin/years/:year/approve-high',
  isAdmin,
  validate(rewindYearParam, 'params'),
  ok((req) => rewind.approveHighCards(req.params.year, req.user._id)),
);
router.post(
  '/admin/reorder',
  isAdmin,
  validate(rewindReorderSchema),
  ok((req) => rewind.reorderCards(req.body.year, req.body.ids)),
);
router.get(
  '/admin/prices',
  isAdmin,
  ok(() => rewind.adminPrices()),
);
router.patch(
  '/admin/prices/:id',
  isAdmin,
  validate(rewindIdParam, 'params'),
  validate(rewindPriceUpdateSchema),
  ok((req) => rewind.updatePrice(req.params.id, req.body)),
);
router.post(
  '/admin/prices/:id/status',
  isAdmin,
  validate(rewindIdParam, 'params'),
  validate(rewindStatusSchema),
  ok((req) => rewind.setPriceStatus(req.params.id, req.body.status, req.user._id)),
);
router.post(
  '/admin/prices/approve-high',
  isAdmin,
  ok((req) => rewind.approveHighPrices(req.user._id)),
);

// Public
router.get(
  '/years',
  readLimit,
  cachedOk(() => rewind.listYears()),
);
router.get(
  '/prices',
  readLimit,
  cachedOk(() => rewind.getPrices()),
);
router.get(
  '/life',
  readLimit,
  validate(rewindLifeQuery, 'query'),
  cachedOk((req) => rewind.getLife(req.query.born)),
);
router.get(
  '/:year',
  readLimit,
  validate(rewindYearParam, 'params'),
  cachedOk((req) => rewind.getYear(req.params.year)),
);

export default router;
