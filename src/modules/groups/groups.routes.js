import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import {
  groupCreateSchema,
  groupLogoSchema,
  groupSlugSchema,
  groupUpdateSchema,
} from '../../validation/groupSchema.js';
import * as groups from './groups.service.js';
import {
  decodeBase64Image,
  readLogo,
  removeLogo,
  setLogo,
} from '../../services/groups/groupLogo.js';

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

// The logo (Phase 39): set from an image the admin's browser already shrank, or removed.
router.put(
  '/admin/:id/logo',
  isAdmin,
  validate(groupLogoSchema),
  ok((req) => setLogo(req.params.id, decodeBase64Image(req.body.image))),
);
router.delete(
  '/admin/:id/logo',
  isAdmin,
  ok((req) => removeLogo(req.params.id)),
);

// Public
// The logo file. The page asks for ?v=<hash>, which changes with the image, so it is cached for a
// year; the type comes from the stored (checked) image, never from the request.
router.get(
  '/:slug/logo',
  validate(groupSlugSchema, 'params'),
  asyncWrapper(async (req, res) => {
    const logo = await readLogo(req.params.slug);
    if (!logo) return res.status(404).end();
    const tag = `"${logo.hash}"`;
    res.set({
      'Content-Type': logo.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: tag,
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    if (req.headers['if-none-match'] === tag) return res.status(304).end();
    return res.send(logo.data);
  }),
);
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
