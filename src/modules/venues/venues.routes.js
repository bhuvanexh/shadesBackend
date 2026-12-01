import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import requireGoogleUser from '../../middlewares/google.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import {
  venueCreateSchema,
  venueLinkSchema,
  venueListSchema,
  venueReverseSchema,
  venueSearchSchema,
  venueUpdateSchema,
} from '../../validation/venueSchema.js';
import * as service from './venues.service.js';

// Venue search (our places list), pin and Google Maps link lookups for submitters and admins
// (Google users only), and the admin places library.
const router = Router();
const send = (fn) =>
  asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));
// Same budget as /geo: typing in a search box fires a few requests per second at most.
const searchLimit = rateLimit({
  keyFn: (req) => `venues:${req.user._id}`,
  limit: 60,
  windowSec: 60,
});

router.use(authenticate, requireGoogleUser);
router.get(
  '/search',
  searchLimit,
  validate(venueSearchSchema, 'query'),
  send((req) => service.search(req.query)),
);
router.get(
  '/reverse',
  searchLimit,
  validate(venueReverseSchema, 'query'),
  send((req) => service.reverse(req.query)),
);

router.post(
  '/link',
  searchLimit,
  validate(venueLinkSchema),
  send((req) => service.fromMapsLink(req.body)),
);

router.get(
  '/',
  requireAdmin,
  validate(venueListSchema, 'query'),
  send((req) => service.list(req.query)),
);
router.post(
  '/',
  requireAdmin,
  validate(venueCreateSchema),
  asyncWrapper(async (req, res) =>
    res.status(201).json(new ApiResponse(201, await service.create(req.body, req.user._id))),
  ),
);
router.patch(
  '/:id',
  requireAdmin,
  validate(venueUpdateSchema),
  send((req) => service.update(req.params.id, req.body)),
);
router.delete(
  '/:id',
  requireAdmin,
  send((req) => service.remove(req.params.id)),
);

export default router;
