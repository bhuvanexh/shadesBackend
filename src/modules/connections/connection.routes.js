import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './connection.controller.js';
import { sendConnectionSchema } from '../../validation/connectionSchema.js';

const router = Router();

router.post('/', authenticate, validate(sendConnectionSchema), ctrl.sendRequest);
router.get('/incoming', authenticate, ctrl.listIncoming);
router.get('/outgoing', authenticate, ctrl.listOutgoing);
router.post('/:id/accept', authenticate, ctrl.accept);
router.post('/:id/decline', authenticate, ctrl.decline);
router.delete('/:id', authenticate, ctrl.revokeOrEnd);

export default router;
