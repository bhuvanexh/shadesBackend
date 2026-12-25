import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import rateLimit from '../../middlewares/rateLimit.js';
import requireFeature from '../../middlewares/feature.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import * as Cards from '../../services/cards/index.js';
import ApiError from '../../utils/ApiError.js';

// Card images (spec §11). PNG responses. Your own shade cards need your account; OG images and
// Interlinked result cards are public (preview-level information, unguessable result ids).
const router = Router();

const send = (res, { png, cached }, { isPublic }) => {
  res
    .status(200)
    // Images with a picture behind them are JPEGs (0xff 0xd8), the rest PNGs.
    .type(png[0] === 0xff ? 'jpeg' : 'png')
    .set('Cache-Control', isPublic ? 'public, max-age=3600' : 'private, no-store')
    .set('X-Card-Cache', cached ? 'hit' : 'miss')
    .send(png);
};
const renderLimit = rateLimit({ keyFn: (req) => `cards:${req.ip}`, limit: 120, windowSec: 60 });
const strip = (s) => String(s).replace(/\.(png|jpg)$/i, '');

router.get(
  '/me/:shade',
  authenticate,
  renderLimit,
  asyncWrapper(async (req, res) =>
    send(res, await Cards.myCard(req.user, strip(req.params.shade)), { isPublic: false }),
  ),
);
router.get(
  '/og/u/:username',
  renderLimit,
  asyncWrapper(async (req, res) =>
    send(res, await Cards.ogProfile(strip(req.params.username)), { isPublic: true }),
  ),
);
router.get(
  '/og/i/:code',
  renderLimit,
  asyncWrapper(async (req, res) =>
    send(res, await Cards.ogTest(strip(req.params.code)), { isPublic: true }),
  ),
);
router.get(
  '/og/e/:id',
  renderLimit,
  asyncWrapper(async (req, res) =>
    send(res, await Cards.ogEvent(strip(req.params.id)), { isPublic: true }),
  ),
);
// Things people send each other (Phase 55): a friend quiz, a group vote, the day's puzzle.
router.get(
  '/og/q/:code',
  renderLimit,
  asyncWrapper(async (req, res) =>
    send(res, await Cards.ogQuiz(strip(req.params.code)), { isPublic: true }),
  ),
);
router.get(
  '/og/v/:code',
  renderLimit,
  asyncWrapper(async (req, res) =>
    send(res, await Cards.ogVote(strip(req.params.code)), { isPublic: true }),
  ),
);
router.get(
  '/og/chaar/:n',
  renderLimit,
  asyncWrapper(async (req, res) =>
    send(res, await Cards.ogChaar(Number(strip(req.params.n))), { isPublic: true }),
  ),
);
router.get(
  ['/og/default', '/og/default.png', '/og/default.jpg'],
  renderLimit,
  asyncWrapper(async (_req, res) => send(res, await Cards.ogDefault(), { isPublic: true })),
);
router.get(
  '/interlinked/:slug',
  requireFeature('interlinkedTest'),
  optionalAuthenticate,
  renderLimit,
  asyncWrapper(async (req, res) =>
    send(res, await Cards.interlinkedResultCard(strip(req.params.slug), req.user?._id), {
      isPublic: true,
    }),
  ),
);

// Rewind share images (Phase 40): approved content only, public, no account.
router.get(
  '/rewind/card/:cardId',
  renderLimit,
  asyncWrapper(async (req, res) => {
    const id = strip(req.params.cardId);
    if (!/^\d{4}-[a-z0-9-]{1,76}$/.test(id)) throw new ApiError(404, 'Card not found');
    send(res, await Cards.rewindShareCard(id), { isPublic: true });
  }),
);
router.get(
  '/rewind/life/:born',
  renderLimit,
  asyncWrapper(async (req, res) => {
    const born = Number(strip(req.params.born));
    if (!Number.isInteger(born)) throw new ApiError(404, 'Card not found');
    send(res, await Cards.rewindLifeShareCard(born), { isPublic: true });
  }),
);

// A shooting star (Phase 43): public, no account; live stars only.
router.get(
  '/star/:id',
  renderLimit,
  asyncWrapper(async (req, res) => {
    const id = strip(req.params.id);
    if (!/^[a-f0-9]{24}$/.test(id)) throw new ApiError(404, 'Card not found');
    send(res, await Cards.starShareCard(id), { isPublic: true });
  }),
);

export default router;
