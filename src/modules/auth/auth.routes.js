import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import rateLimit from '../../middlewares/rateLimit.js';
import { nodeEnv } from '../../config/env.js';
import * as ctrl from './auth.controller.js';
import {
  devLoginSchema,
  googleSchema,
  guestSchema,
  upgradeSchema,
} from '../../validation/authSchema.js';

const router = Router();

// Guests cost nothing to create; cap per IP so a script can't mint thousands (NOTICED N10).
const guestLimiter = rateLimit({ keyFn: (req) => `guest:${req.ip}`, limit: 10, windowSec: 3600 });
const googleLimiter = rateLimit({ keyFn: (req) => `google:${req.ip}`, limit: 30, windowSec: 60 });

router.post(
  '/google',
  googleLimiter,
  validate(googleSchema, 'body', { stripUnknown: false }),
  ctrl.google,
);
router.post(
  '/guest',
  guestLimiter,
  validate(guestSchema, 'body', { stripUnknown: false }),
  ctrl.guest,
);
router.post(
  '/upgrade',
  authenticate,
  googleLimiter,
  validate(upgradeSchema, 'body', { stripUnknown: false }),
  ctrl.upgrade,
);
router.post('/logout', authenticate, ctrl.logout);

// Development only: these routes do not exist at all when NODE_ENV=production (spec §4.3).
if (nodeEnv !== 'production') {
  router.get('/dev-users', ctrl.devUsers);
  router.post('/dev-login', validate(devLoginSchema), ctrl.devLogin);
}

export default router;
