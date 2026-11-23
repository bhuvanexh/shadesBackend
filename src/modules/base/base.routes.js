import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './base.controller.js';
import {
  baseListSchema,
  basePostSchema,
  baseReportSchema,
  baseMuteSchema,
  baseSettingsSchema,
} from '../../validation/baseSchema.js';

// Base chat (spec §12), mounted behind FEATURE_BASE_CHAT. Reading is public; posting needs an
// account; moderation needs an admin. Posting rules live in the service.
const router = Router();

router.get('/messages', optionalAuthenticate, validate(baseListSchema, 'query'), ctrl.list);
router.get('/state', optionalAuthenticate, ctrl.state);
router.get('/latest', ctrl.latest);
router.post('/messages', authenticate, validate(basePostSchema), ctrl.post);
router.post('/messages/:id/report', authenticate, validate(baseReportSchema), ctrl.report);

router.delete('/messages/:id', authenticate, requireAdmin, ctrl.remove);
router.post('/mute/:userId', authenticate, requireAdmin, validate(baseMuteSchema), ctrl.mute);
router.put('/settings', authenticate, requireAdmin, validate(baseSettingsSchema), ctrl.settings);
router.get('/reports', authenticate, requireAdmin, ctrl.reported);

export default router;
