import { Router } from 'express';
import { optionalAuthenticate } from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './people.controller.js';
import { peoplePicksSchema, peopleShadeSchema } from '../../validation/peopleSchema.js';

// The People globe (spec §7.2–7.3). Public: browsing never needs an account (AGENT_RULES §5).
// Signed-in viewers don't see people they blocked or who blocked them.
const router = Router();

router.get('/dots', optionalAuthenticate, validate(peopleShadeSchema, 'query'), ctrl.getDots);
router.get('/areas', optionalAuthenticate, validate(peopleShadeSchema, 'query'), ctrl.getAreas);
router.get('/picks', optionalAuthenticate, validate(peoplePicksSchema, 'query'), ctrl.getPicks);
router.get('/stats', ctrl.getStats);

export default router;
