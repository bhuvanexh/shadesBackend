import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import requireFeature from '../../middlewares/feature.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as ctrl from './people.controller.js';
import { getNightRadio } from './radio.service.js';
import {
  peopleByItemSchema,
  peoplePicksSchema,
  peopleShadeSchema,
  peopleTopSchema,
} from '../../validation/peopleSchema.js';

// The People globe (spec §7.2–7.3). Phase 23: needs an account (a guest is enough); only the Events
// globe is open to visitors. Viewers don't see people they blocked or who blocked them.
const router = Router();

router.get('/dots', authenticate, validate(peopleShadeSchema, 'query'), ctrl.getDots);
router.get('/areas', authenticate, validate(peopleShadeSchema, 'query'), ctrl.getAreas);
router.get('/picks', authenticate, validate(peoplePicksSchema, 'query'), ctrl.getPicks);
router.get('/stats', ctrl.getStats);
// Phase 51: Delhi Night Radio — visitors get broadcast count only; accounts get live room tracks.
router.get(
  '/radio',
  requireFeature('nightRadio'), // off by default since Phase 55 (Apple's preview terms)
  optionalAuthenticate,
  asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await getNightRadio(req.user)))),
);
// Stats panel (Phase 37): top picks per list, and who picked one. Accounts only, like the globe.
router.get('/top', authenticate, validate(peopleTopSchema, 'query'), ctrl.getTopPicks);
router.get(
  '/by-item/:itemId',
  authenticate,
  validate(peopleByItemSchema, 'params'),
  ctrl.getByItem,
);

export default router;
