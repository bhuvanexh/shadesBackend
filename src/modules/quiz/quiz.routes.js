import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import device from '../../middlewares/device.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import {
  quizAnswerSchema,
  quizCodeParam,
  quizCreateSchema,
  quizPlayParam,
} from '../../validation/quizSchema.js';
import * as quiz from './quiz.service.js';

// "How well do you know @name?" (spec §11.6). Making one needs an account (a guest one is enough);
// playing needs only a name.
const router = Router();
const HOUR = 60 * 60;
const ok = (fn) =>
  asyncWrapper(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(new ApiResponse(200, await fn(req)));
  });
const who = (req) => ({ viewer: req.user || null, deviceHash: req.deviceHash || null });
const ownLimit = rateLimit({
  keyFn: (req) => `quiz_own:${req.user._id}`,
  limit: 60,
  windowSec: HOUR,
});
const readLimit = rateLimit({ keyFn: (req) => `quiz_read:${req.ip}`, limit: 240, windowSec: 60 });
const playLimits = [
  rateLimit({ keyFn: (req) => `quiz_play_d:${req.deviceHash}`, limit: 30, windowSec: HOUR }),
  rateLimit({ keyFn: (req) => `quiz_play_ip:${req.ip}`, limit: 200, windowSec: HOUR }),
];

router.get(
  '/mine',
  authenticate,
  ok((req) => quiz.mine(req.user)),
);
router.post(
  '/',
  authenticate,
  ownLimit,
  validate(quizCreateSchema),
  ok((req) => quiz.create(req.user, req.body)),
);
router.delete(
  '/mine',
  authenticate,
  ownLimit,
  ok((req) => quiz.remove(req.user)),
);
router.delete(
  '/mine/plays/:id',
  authenticate,
  ownLimit,
  validate(quizPlayParam, 'params'),
  ok((req) => quiz.removePlay(req.user, req.params.id)),
);
router.get(
  '/:code',
  optionalAuthenticate,
  device('quiz', { required: false }),
  readLimit,
  validate(quizCodeParam, 'params'),
  ok((req) => quiz.get(req.params.code, who(req))),
);
router.post(
  '/:code/play',
  optionalAuthenticate,
  device('quiz'),
  playLimits,
  validate(quizCodeParam, 'params'),
  validate(quizAnswerSchema),
  ok((req) => quiz.play(req.params.code, req.body, who(req))),
);

export default router;
