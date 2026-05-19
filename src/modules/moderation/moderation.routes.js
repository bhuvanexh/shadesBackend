import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './moderation.controller.js';
import { fileReportSchema } from '../../validation/messageSchema.js';

const router = Router();

router.post('/block/:userId', authenticate, ctrl.blockUser);
router.delete('/block/:userId', authenticate, ctrl.unblockUser);
router.get('/blocked', authenticate, ctrl.listBlocked);
router.post('/reports', authenticate, validate(fileReportSchema), ctrl.fileReport);

export default router;
