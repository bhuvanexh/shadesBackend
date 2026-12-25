import { Router } from 'express';
import authRoutes from '../modules/auth/auth.routes.js';
import userRoutes from '../modules/users/user.routes.js';
import { catalogRoutes, myShadeRoutes, shadeRoutes } from '../modules/shades/shade.routes.js';
import peopleRoutes from '../modules/people/people.routes.js';
import { connectionRoutes, fistBumpRoutes } from '../modules/fistbumps/fistbump.routes.js';
import matchRoutes from '../modules/match/match.routes.js';
import notificationRoutes from '../modules/notifications/notification.routes.js';
import emailRoutes from '../modules/email/email.routes.js';
import cardRoutes from '../modules/cards/cards.routes.js';
import interlinkedRoutes from '../modules/interlinked/interlinked.routes.js';
import baseRoutes from '../modules/base/base.routes.js';
import messagingRoutes from '../modules/messaging/messaging.routes.js';
import moderationRoutes from '../modules/moderation/moderation.routes.js';
import areaRoutes from '../modules/areas/areas.routes.js';
import eventRoutes from '../modules/events/events.routes.js';
import venueRoutes from '../modules/venues/venues.routes.js';
import configRoutes from '../modules/config/config.routes.js';
import adminRoutes from '../modules/admin/admin.routes.js';
import groupRoutes from '../modules/groups/groups.routes.js';
import aiRoutes from '../modules/ai/ai.routes.js';
import draftRoutes from '../modules/drafts/drafts.routes.js';
import instagramRoutes from '../modules/instagram/instagram.routes.js';
import groupDraftRoutes from '../modules/groupDrafts/groupDrafts.routes.js';
import rewindRoutes from '../modules/rewind/rewind.routes.js';
import starRoutes from '../modules/stars/stars.routes.js';
import chaarRoutes from '../modules/chaar/chaar.routes.js';
import quizRoutes from '../modules/quiz/quiz.routes.js';
import voteRoutes from '../modules/votes/votes.routes.js';
import requireFeature from '../middlewares/feature.js';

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
router.use('/fistbumps', fistBumpRoutes);
router.use('/connections', connectionRoutes);
router.use('/match', matchRoutes);
router.use('/notifications', notificationRoutes);
router.use('/email', emailRoutes);
router.use('/cards', cardRoutes);
router.use('/interlinked', requireFeature('interlinkedTest'), interlinkedRoutes);
router.use('/base', requireFeature('baseChat'), baseRoutes);
// 1:1 chat stays behind FEATURE_CHAT_1TO1 (off): the UI shows 'Chat · coming soon' (spec §9).
router.use('/conversations', requireFeature('chat1to1'), messagingRoutes);
router.use('/moderation', moderationRoutes);
router.use('/areas', areaRoutes);
router.use('/events', eventRoutes);
router.use('/groups', groupRoutes);
router.use('/venues', venueRoutes);
router.use('/config', configRoutes);
// Rewind, India year by year (Phase 40): public reads, admin review.
router.use('/rewind', rewindRoutes);
// Shooting stars (Phase 43, were fireflies in Phase 41): messages to Delhi; no account needed.
router.use('/stars', starRoutes);
// Chaar, the daily puzzle (Phase 55): no account, nothing stored.
router.use('/chaar', chaarRoutes);
// The friend quiz and the group vote (Phase 55): made to be sent to people without an account.
router.use('/quiz', quizRoutes);
router.use('/votes', voteRoutes);
// AI providers and AI event drafts (Phase 31). Admin role only (checked in each router).
router.use('/admin/ai', aiRoutes);
router.use('/admin/drafts', draftRoutes);
router.use('/admin/instagram', instagramRoutes);
router.use('/admin/group-drafts', groupDraftRoutes);
// Launch board, moderation, charts and the audit log (spec §14). Admin role only.
router.use('/admin', adminRoutes);

export default router;
