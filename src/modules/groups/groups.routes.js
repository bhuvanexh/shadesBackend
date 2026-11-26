import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import {
  groupCreateSchema,
  groupSlugSchema,
  groupUpdateSchema,
} from '../../validation/groupSchema.js';
import * as groups from './groups.service.js';

// Organising groups (spec §13, Phase 11). Browsing is public; changes are admin-only.
const router = Router();
const ok = (fn) => asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));
const isAdmin = [authenticate, requireAdmin];

// Admin (before /:slug so "admin" isn't read as a slug)
router.get(
  '/admin/all',
  isAdmin,
  ok(() => groups.listAllGroups()),
);
router.post(
  '/admin',
  isAdmin,
  validate(groupCreateSchema),
  asyncWrapper(async (req, res) =>
    res.status(201).json(new ApiResponse(201, await groups.createGroup(req.body, req.user._id))),
  ),
);
router.patch(
  '/admin/:id',
  isAdmin,
  validate(groupUpdateSchema),
  ok((req) => groups.updateGroup(req.params.id, req.body)),
);

// Public
router.get(
  '/',
  ok(() => groups.listGroups()),
);
router.get(
  '/:slug',
  optionalAuthenticate,
  validate(groupSlugSchema, 'params'),
  ok((req) => groups.getGroup(req.params.slug, req.user)),
);

export default router;
