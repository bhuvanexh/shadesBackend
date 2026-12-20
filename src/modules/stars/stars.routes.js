import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import ApiError from '../../utils/ApiError.js';
import {
  starAdminQuery,
  starHiddenSchema,
  starIdParam,
  starSendSchema,
  starSearchSchema,
} from '../../validation/starSchema.js';
import * as stars from './stars.service.js';

// Shooting stars (Phase 43, spec §7.6). No account needed: the browser sends a random id it keeps
// (X-Shades-Device), hashed on arrival; it only ever counts "this phone" for limits and catches.
const router = Router();
const DEVICE = /^[A-Za-z0-9-]{16,64}$/;

/** Attach req.deviceHash; `required` refuses requests without a device id. */
const device =
  (required = true) =>
  (req, _res, next) => {
    const id = req.get('X-Shades-Device');
    if (id && DEVICE.test(id)) req.deviceHash = stars.hashDevice(id);
    else if (required) return next(new ApiError(400, 'Missing device id', [], 'STAR_DEVICE'));
    return next();
  };
const ctx = (req) => ({ viewer: req.user || null, deviceHash: req.deviceHash || null });
const ok = (fn) =>
  asyncWrapper(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(new ApiResponse(200, await fn(req)));
  });
const isAdmin = [authenticate, requireAdmin];

const DAY = 24 * 60 * 60;
// Sending: 5 a day per phone and 20 a day per network (a college or office shares one IP).
const sendLimits = [
  rateLimit({ keyFn: (req) => `star_send_d:${req.deviceHash}`, limit: 5, windowSec: DAY }),
  rateLimit({ keyFn: (req) => `star_send_ip:${req.ip}`, limit: 20, windowSec: DAY }),
];
const actLimit = rateLimit({
  keyFn: (req) => `star_act:${req.deviceHash}`,
  limit: 120,
  windowSec: 60 * 60,
});
const readLimit = rateLimit({ keyFn: (req) => `star_read:${req.ip}`, limit: 240, windowSec: 60 });
const searchMinute = (limit, suffix) =>
  rateLimit({ keyFn: (req) => `star_search_${suffix}:${req.ip}`, limit, windowSec: 60 });
const searchDaily = rateLimit({
  keyFn: (req) => `star_search_day:${req.ip}`,
  limit: 1000,
  windowSec: DAY,
});
const searchLocal = searchMinute(120, 'local');
const searchLive = searchMinute(15, 'live');

// Admin (before /:id)
router.get(
  '/admin/all',
  isAdmin,
  validate(starAdminQuery, 'query'),
  ok((req) => stars.adminList(req.query)),
);
router.post(
  '/admin/:id/hidden',
  isAdmin,
  validate(starIdParam, 'params'),
  validate(starHiddenSchema),
  ok((req) => stars.adminSetHidden(req.params.id, req.body.hidden)),
);

router.get(
  '/sky',
  optionalAuthenticate,
  device(false),
  readLimit,
  ok((req) => stars.sky(ctx(req))),
);
router.get(
  '/mine',
  optionalAuthenticate,
  device(),
  readLimit,
  ok((req) => stars.mine(ctx(req))),
);
router.get(
  '/caught',
  optionalAuthenticate,
  device(false),
  (req, _res, next) =>
    req.deviceHash || req.user
      ? next()
      : next(new ApiError(400, 'Missing device id', [], 'STAR_DEVICE')),
  readLimit,
  ok((req) => stars.caught(ctx(req))),
);
router.get(
  '/search',
  (req, res, next) => (req.query.source === 'local' ? searchLocal : searchLive)(req, res, next),
  searchDaily,
  validate(starSearchSchema, 'query'),
  ok((req) => stars.search(req.query)),
);
router.post(
  '/',
  optionalAuthenticate,
  device(),
  validate(starSendSchema),
  ...sendLimits,
  ok((req) => stars.send(req.body, ctx(req))),
);
router.get(
  '/:id',
  optionalAuthenticate,
  device(false),
  readLimit,
  validate(starIdParam, 'params'),
  ok((req) => stars.getOne(req.params.id, ctx(req))),
);
for (const [path, fn] of [
  ['catch', stars.catchOne],
  ['report', stars.report],
])
  router.post(
    `/:id/${path}`,
    optionalAuthenticate,
    device(),
    actLimit,
    validate(starIdParam, 'params'),
    ok((req) => fn(req.params.id, ctx(req))),
  );

export default router;
