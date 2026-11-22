import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './fistbump.controller.js';
import { sendFistBumpSchema } from '../../validation/fistBumpSchema.js';

// Fist bumps (spec §9): /fistbumps for bumps, /connections for accepted ones. The service enforces
// Google-only, limits, blocks and expiry.
export const fistBumpRoutes = Router();
fistBumpRoutes.post(
  '/',
  authenticate,
  rateLimit({ keyFn: (req) => `fistbump_send:${req.user._id}`, limit: 30, windowSec: 60 }),
  validate(sendFistBumpSchema),
  ctrl.send,
);
fistBumpRoutes.get('/incoming', authenticate, ctrl.listIncoming);
fistBumpRoutes.get('/outgoing', authenticate, ctrl.listOutgoing);
fistBumpRoutes.post('/:id/accept', authenticate, ctrl.accept);
fistBumpRoutes.delete('/:id', authenticate, ctrl.withdraw);

export const connectionRoutes = Router();
connectionRoutes.get('/', authenticate, ctrl.listConnections);
connectionRoutes.delete('/:userId', authenticate, ctrl.removeConnection);
