import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './user.controller.js';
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
router.get('/:username', authenticate, ctrl.getPublicProfile);

export default router;
