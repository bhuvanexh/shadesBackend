import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './user.controller.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import { listPlans } from '../events/events.service.js';
import {
  setLocationSchema,
  updateMeSchema,
  usernameQuerySchema,
} from '../../validation/userSchema.js';

const router = Router();

// Public: sign-up checks the name before any account exists.
const usernameLimiter = rateLimit({
  keyFn: (req) => `username:${req.ip}`,
  limit: 60,
  windowSec: 60,
});
router.get(
  '/username-available',
  usernameLimiter,
  validate(usernameQuerySchema, 'query'),
  ctrl.usernameAvailable,
);

router.get('/me', authenticate, ctrl.getMe);
router.patch('/me', authenticate, validate(updateMeSchema), ctrl.updateMe);
router.put(
  '/me/location',
  authenticate,
  validate(setLocationSchema, 'body', { stripUnknown: false }),
  ctrl.setLocation,
);
router.delete('/me/location', authenticate, ctrl.clearLocation);
router.delete('/me', authenticate, ctrl.deleteMe);
// Public: visitors get the preview; the service applies the full-profile gate (spec §8).
router.get('/:username', optionalAuthenticate, ctrl.getPublicProfile);
// The events someone is in (Phase 11): signed-in viewers; the person can hide them.
router.get(
  '/:username/plans',
  optionalAuthenticate,
  asyncWrapper(async (req, res) =>
    res.json(new ApiResponse(200, await listPlans(req.params.username, req.user))),
  ),
);

export default router;
