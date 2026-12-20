import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import ApiError from '../../utils/ApiError.js';
import {
  fireflyAdminQuery,
  fireflyHiddenSchema,
  fireflyIdParam,
  fireflyReleaseSchema,
} from '../../validation/fireflySchema.js';
import * as fireflies from './fireflies.service.js';

// Fireflies (Phase 41, spec §7.6). No account needed: the browser sends a random id it keeps
// (X-Shades-Device), hashed on arrival; it only ever counts "this phone" for limits and catches.
const router = Router();
const DEVICE = /^[A-Za-z0-9-]{16,64}$/;

/** Attach req.deviceHash; `required` refuses requests without a device id. */
const device =
  (required = true) =>
  (req, _res, next) => {
    const id = req.get('X-Shades-Device');
    if (id && DEVICE.test(id)) req.deviceHash = fireflies.hashDevice(id);
    else if (required) return next(new ApiError(400, 'Missing device id', [], 'FIREFLY_DEVICE'));
    return next();
  };
const ctx = (req) => ({ viewer: req.user || null, deviceHash: req.deviceHash || null });
const ok = (fn) => asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));
const isAdmin = [authenticate, requireAdmin];

const DAY = 24 * 60 * 60;
// Releases: 5 a day per phone and 20 a day per network (a college or office shares one IP).
const releaseLimits = [
  rateLimit({ keyFn: (req) => `ff_release_d:${req.deviceHash}`, limit: 5, windowSec: DAY }),
  rateLimit({ keyFn: (req) => `ff_release_ip:${req.ip}`, limit: 20, windowSec: DAY }),
];
const actLimit = rateLimit({
  keyFn: (req) => `ff_act:${req.deviceHash}`,
  limit: 120,
  windowSec: 60 * 60,
});
const readLimit = rateLimit({ keyFn: (req) => `ff_read:${req.ip}`, limit: 240, windowSec: 60 });

// Admin (before /:id)
router.get(
  '/admin/all',
  isAdmin,
  validate(fireflyAdminQuery, 'query'),
  ok((req) => fireflies.adminList(req.query)),
);
router.post(
  '/admin/:id/hidden',
  isAdmin,
  validate(fireflyIdParam, 'params'),
  validate(fireflyHiddenSchema),
  ok((req) => fireflies.adminSetHidden(req.params.id, req.body.hidden)),
);

router.get(
  '/',
  readLimit,
  asyncWrapper(async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=30');
    res.json(new ApiResponse(200, await fireflies.listActive()));
  }),
);
router.get(
  '/mine',
  optionalAuthenticate,
  device(),
  readLimit,
  ok((req) => fireflies.mine(ctx(req))),
);
router.post(
  '/',
  optionalAuthenticate,
  device(),
  validate(fireflyReleaseSchema),
  ...releaseLimits,
  ok((req) => fireflies.release(req.body, ctx(req))),
);
router.get(
  '/:id',
  optionalAuthenticate,
  device(false),
  readLimit,
  validate(fireflyIdParam, 'params'),
  ok((req) => fireflies.getOne(req.params.id, ctx(req))),
);
for (const [path, fn] of [
  ['catch', fireflies.catchOne],
  ['fly-on', fireflies.flyOn],
  ['report', fireflies.report],
])
  router.post(
    `/:id/${path}`,
    optionalAuthenticate,
    device(),
    actLimit,
    validate(fireflyIdParam, 'params'),
    ok((req) => fn(req.params.id, ctx(req))),
  );

export default router;
