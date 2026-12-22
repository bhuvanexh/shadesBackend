import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import rateLimit from '../../middlewares/rateLimit.js';
import * as ctrl from './user.controller.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import { listPlans } from '../events/events.service.js';
import {
  approveRoomNote,
  createRoomNote,
  deleteRoomNote,
  listRoomNotes,
} from './roomNotes.service.js';
import {
  createRoomNoteSchema,
  roomNoteIdParam,
  setLocationSchema,
  updateMeSchema,
  usernameQuerySchema,
} from '../../validation/userSchema.js';

const router = Router();

// Public: sign-up checks the name before any account exists.
const usernameLimiter = rateLimit({
  keyFn: (req) => `username:${req.ip}`,
  limit: 60,
  windowSec: 60,
});
const roomNoteLimiter = rateLimit({
  keyFn: (req) => `room-note:${req.ip}`,
  limit: 20,
  windowSec: 600,
});
router.get(
  '/username-available',
  usernameLimiter,
  validate(usernameQuerySchema, 'query'),
  ctrl.usernameAvailable,
);

router.get('/me', authenticate, ctrl.getMe);
router.patch('/me', authenticate, validate(updateMeSchema), ctrl.updateMe);
router.put(
  '/me/location',
  authenticate,
  validate(setLocationSchema, 'body', { stripUnknown: false }),
  ctrl.setLocation,
);
router.delete('/me/location', authenticate, ctrl.clearLocation);
router.delete('/me', authenticate, ctrl.deleteMe);

// Phase 50: corkboard sticky notes (owner approval + public visitor drop).
router.patch(
  '/me/notes/:noteId/approve',
  authenticate,
  validate(roomNoteIdParam, 'params'),
  asyncWrapper(async (req, res) =>
    res.json(new ApiResponse(200, await approveRoomNote(req.user._id, req.params.noteId))),
  ),
);
router.delete(
  '/me/notes/:noteId',
  authenticate,
  validate(roomNoteIdParam, 'params'),
  asyncWrapper(async (req, res) =>
    res.json(new ApiResponse(200, await deleteRoomNote(req.user._id, req.params.noteId))),
  ),
);
router.get(
  '/:username/notes',
  optionalAuthenticate,
  asyncWrapper(async (req, res) =>
    res.json(new ApiResponse(200, await listRoomNotes(req.params.username, req.user))),
  ),
);
router.post(
  '/:username/notes',
  roomNoteLimiter,
  optionalAuthenticate,
  validate(createRoomNoteSchema),
  asyncWrapper(async (req, res) =>
    res.status(201).json(
      new ApiResponse(
        201,
        await createRoomNote(req.params.username, req.body, {
          viewer: req.user,
          deviceId: String(req.headers['x-device-id'] || req.ip || ''),
        }),
      ),
    ),
  ),
);

// Public: visitors get the preview; the service applies the full-profile gate (spec §8).
router.get('/:username', optionalAuthenticate, ctrl.getPublicProfile);
// The events someone is in (Phase 11): signed-in viewers; the person can hide them.
router.get(
  '/:username/plans',
  optionalAuthenticate,
  asyncWrapper(async (req, res) =>
    res.json(new ApiResponse(200, await listPlans(req.params.username, req.user))),
  ),
);

export default router;
