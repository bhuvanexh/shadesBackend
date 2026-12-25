import { Router } from 'express';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import ApiError from '../../utils/ApiError.js';
import { chaarGuessSchema, chaarNumberParam } from '../../validation/chaarSchema.js';
import * as chaar from '../../services/chaar/index.js';

// Chaar (spec §7.8). The server deals the tiles and grades each guess, so the answers aren't sitting
// in the page; nothing about a player is stored. Tomorrow's board is never served.
const router = Router();
const limit = rateLimit({ keyFn: (req) => `chaar:${req.ip}`, limit: 300, windowSec: 60 });

const send = (fn) =>
  asyncWrapper(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(new ApiResponse(200, fn(req)));
  });
const released = (req, _res, next) =>
  Number(req.params.n) <= chaar.todayNumber()
    ? next()
    : next(new ApiError(404, 'That board isn’t out yet', [], 'CHAAR_NOT_YET'));
const board = (n) => ({
  n,
  date: chaar.dateOf(n),
  tiles: chaar.tilesFor(n),
  today: chaar.todayNumber(),
  nextAt: chaar.nextBoardAt(),
});
const numbered = [limit, validate(chaarNumberParam, 'params'), released];

router.get(
  '/today',
  limit,
  send(() => board(chaar.todayNumber())),
);
router.get(
  '/:n',
  numbered,
  send((req) => board(Number(req.params.n))),
);
router.post(
  '/:n/guess',
  numbered,
  validate(chaarGuessSchema),
  send((req) => {
    const graded = chaar.gradeGuess(Number(req.params.n), req.body.words);
    if (!graded) throw new ApiError(400, 'Pick four tiles from this board', [], 'CHAAR_GUESS');
    return graded;
  }),
);
router.get(
  '/:n/answers',
  numbered,
  send((req) => ({ groups: chaar.answersFor(Number(req.params.n)) })),
);

export default router;
