import { Router } from 'express';
import authRoutes from '../modules/auth/auth.routes.js';
import userRoutes from '../modules/users/user.routes.js';
import { catalogRoutes, myShadeRoutes, shadeRoutes } from '../modules/shades/shade.routes.js';
import peopleRoutes from '../modules/people/people.routes.js';
import connectionRoutes from '../modules/connections/connection.routes.js';
import messagingRoutes from '../modules/messaging/messaging.routes.js';
import moderationRoutes from '../modules/moderation/moderation.routes.js';
import geoRoutes from '../modules/geo/geo.routes.js';
import eventRoutes from '../modules/events/events.routes.js';
import configRoutes from '../modules/config/config.routes.js';

// Parked and unmounted (DECISIONS): /feed and /matching (AI Match) since Phase 2, because they read
// v1 shade data that v3 no longer has; /globe (v1 people clustering) since Phase 4, replaced by
// /people. Their modules stay in src/modules/ for reference.

const router = Router();

router.use('/auth', authRoutes);
// Before /users so /users/me/shades isn't treated as a username route.
router.use('/users/me/shades', myShadeRoutes);
router.use('/users', userRoutes);
router.use('/shades', shadeRoutes);
router.use('/catalog', catalogRoutes);
router.use('/people', peopleRoutes);
router.use('/connections', connectionRoutes);
router.use('/conversations', messagingRoutes);
router.use('/moderation', moderationRoutes);
router.use('/geo', geoRoutes);
router.use('/events', eventRoutes);
router.use('/config', configRoutes);

export default router;
