import { Router } from 'express';
import Joi from 'joi';
import authenticate from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import { groupDraftCreateSchema, groupFields } from '../../validation/groupSchema.js';
import * as gd from './groupDrafts.service.js';

// Admin → Groups: drafts from Instagram and "Groups you might add" (Phase 33). Admin only.
const router = Router();
const ok = (fn) => asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));
const aiLimit = rateLimit({
  keyFn: (req) => `group-drafts:${req.user._id}`,
  limit: 20,
  windowSec: 600,
});

router.use(authenticate, requireAdmin);

router.get(
  '/suggestions',
  ok(() => gd.suggestions()),
);
router.post(
  '/suggestions/:handle/ignore',
  ok((req) => gd.ignore(req.params.handle)),
);
router.get(
  '/',
  validate(
    Joi.object({ status: Joi.string().valid('open', 'created', 'rejected').default('open') }),
    'query',
  ),
  ok((req) => gd.list(req.query)),
);
router.post(
  '/',
  aiLimit,
  validate(Joi.object({ handle: Joi.string().trim().min(2).max(120).required() })),
  ok((req) => gd.draftFromInstagram(req.user, req.body)),
);
router.patch(
  '/:id',
  validate(Joi.object(groupFields).min(1)),
  ok((req) => gd.update(req.params.id, req.body)),
);
router.post(
  '/:id/reject',
  validate(Joi.object({ note: Joi.string().trim().max(300).allow('') })),
  ok((req) => gd.reject(req.params.id, req.body)),
);
router.post(
  '/:id/create',
  validate(groupDraftCreateSchema),
  ok((req) => gd.create(req.params.id, req.body, req.user._id)),
);

export default router;
