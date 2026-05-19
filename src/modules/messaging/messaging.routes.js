import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './messaging.controller.js';
import { sendMessageSchema } from '../../validation/messageSchema.js';

const router = Router();

router.get('/', authenticate, ctrl.listConversations);
router.get('/:id/messages', authenticate, ctrl.listMessages);
router.post('/:id/messages', authenticate, validate(sendMessageSchema), ctrl.sendMessage);

export default router;
