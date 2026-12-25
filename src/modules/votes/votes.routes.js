import { Router } from 'express';
import device from '../../middlewares/device.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import { voteCastSchema, voteCodeParam, voteCreateSchema } from '../../validation/voteSchema.js';
import * as votes from './votes.service.js';

// The group vote (spec §7.9). No account; the browser's random id counts one vote per phone.
const router = Router();
const HOUR = 60 * 60;
const ok = (fn) =>
  asyncWrapper(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(new ApiResponse(200, await fn(req)));
  });
// A college or an office shares one address, so the per-network limits are loose.
const createLimits = [
  rateLimit({ keyFn: (req) => `vote_new_d:${req.deviceHash}`, limit: 15, windowSec: 24 * HOUR }),
  rateLimit({ keyFn: (req) => `vote_new_ip:${req.ip}`, limit: 100, windowSec: 24 * HOUR }),
];
const readLimit = rateLimit({ keyFn: (req) => `vote_read:${req.ip}`, limit: 300, windowSec: 60 });
const castLimit = rateLimit({
  keyFn: (req) => `vote_cast:${req.deviceHash}`,
  limit: 60,
  windowSec: HOUR,
});

router.post(
  '/',
  device('vote'),
  validate(voteCreateSchema),
  createLimits,
  ok((req) => votes.create(req.body.events)),
);
router.get(
  '/:code',
  device('vote', { required: false }),
  readLimit,
  validate(voteCodeParam, 'params'),
  ok((req) => votes.get(req.params.code, req.deviceHash)),
);
router.post(
  '/:code/vote',
  device('vote'),
  castLimit,
  validate(voteCodeParam, 'params'),
  validate(voteCastSchema),
  ok((req) => votes.cast(req.params.code, req.body, req.deviceHash)),
);

export default router;
