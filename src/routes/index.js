import { Router } from 'express';
import authRoutes from '../modules/auth/auth.routes.js';
import userRoutes from '../modules/users/user.routes.js';
import shadeRoutes from '../modules/shades/shade.routes.js';
import globeRoutes from '../modules/globe/globe.routes.js';
import feedRoutes from '../modules/feed/feed.routes.js';
import matchingRoutes from '../modules/matching/matching.routes.js';
import connectionRoutes from '../modules/connections/connection.routes.js';
import messagingRoutes from '../modules/messaging/messaging.routes.js';
import moderationRoutes from '../modules/moderation/moderation.routes.js';
import geoRoutes from '../modules/geo/geo.routes.js';
import eventRoutes from '../modules/events/events.routes.js';
import configRoutes from '../modules/config/config.routes.js';

const router = Router();

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/shades', shadeRoutes);
router.use('/globe', globeRoutes);
router.use('/feed', feedRoutes);
router.use('/matching', matchingRoutes);
router.use('/connections', connectionRoutes);
router.use('/conversations', messagingRoutes);
router.use('/moderation', moderationRoutes);
router.use('/geo', geoRoutes);
router.use('/events', eventRoutes);
router.use('/config', configRoutes);

export default router;
