import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './notification.controller.js';
import { listNotificationsSchema, markReadSchema } from '../../validation/notificationSchema.js';

// The bell (spec §10). Live delivery is over the socket; these load and mark them.
const router = Router();

router.get('/', authenticate, validate(listNotificationsSchema, 'query'), ctrl.list);
router.post('/read', authenticate, validate(markReadSchema), ctrl.markRead);

export default router;
