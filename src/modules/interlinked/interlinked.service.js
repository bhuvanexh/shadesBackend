import { randomBytes } from 'node:crypto';
import InterlinkedTest from '../../models/InterlinkedTest.js';
import InterlinkedResult from '../../models/InterlinkedResult.js';
import User from '../../models/User.js';
import UserShade from '../../models/UserShade.js';
import { NOTIFICATION_TYPES } from '../../models/Notification.js';
import ApiError from '../../utils/ApiError.js';
import { EMAIL_TYPES } from '../../services/email/templates.js';
import { countFilledShades } from '../../services/users/permissions.js';
import { blockedIdsFor } from '../people/people.service.js';
import { getMatch } from '../match/match.service.js';
import * as Notifications from '../notifications/notification.service.js';

// The Interlinked test (spec §11.2): any account with a filled shade gets one reusable link; a
// friend with a filled shade takes it and gets a match against the owner, with a verdict.

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes (0/o, 1/l/i)
const randomCode = (n) =>
  [...randomBytes(n)].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');

/** Verdict thresholds (spec §11.2): Interlinked ≥ 70, Within baseline 40–69, Off baseline < 40. */
export const verdictFor = (percent) =>
  percent >= 70 ? 'Interlinked' : percent >= 40 ? 'Within baseline' : 'Off baseline';

const ownerPreview = (u) => ({
  _id: String(u._id),
  username: u.username,
  avatarId: u.avatarId,
  pronouns: u.pronouns || null,
  localityName: u.location?.localityName || null,
});

const publicResult = (r, owner, taker) => ({
  id: r.slug,
  percent: r.percent,
  verdict: r.verdict,
  shared: r.shared,
  reason: r.reason,
  createdAt: r.createdAt,
  owner: owner && ownerPreview(owner),
  taker: taker && ownerPreview(taker),
});

/** POST /interlinked: the person's test (created on first call). Needs a filled shade. */
export const getOrCreateTest = async (user) => {
  if ((await countFilledShades(user._id)) < 1) {
    throw new ApiError(
      400,
      'Fill any shade first, so there’s something to compare',
      [],
      'NEEDS_SHADE',
    );
  }
  const existing = await InterlinkedTest.findOne({ ownerId: user._id }).lean();
  if (existing) return { code: existing.code, created: false };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const test = await InterlinkedTest.create({ code: randomCode(8), ownerId: user._id });
      return { code: test.code, created: true };
    } catch (err) {
      if (err.code !== 11000) throw err;
      const raced = await InterlinkedTest.findOne({ ownerId: user._id }).lean();
      if (raced) return { code: raced.code, created: false };
    }
  }
  throw new ApiError(500, 'Could not create a test link. Try again.');
};

const loadTest = async (code, viewer) => {
  const test = await InterlinkedTest.findOne({ code: String(code).toLowerCase() }).lean();
  if (!test) throw new ApiError(404, 'Test not found');
  const owner = await User.findOne({ _id: test.ownerId, isActive: true }).lean();
  if (!owner) throw new ApiError(404, 'Test not found');
  if (viewer && (await blockedIdsFor(viewer._id)).has(String(owner._id))) {
    throw new ApiError(404, 'Test not found');
  }
  return { test, owner };
};

/** GET /interlinked/:code (public): who it's with, which shades they filled, the viewer's state. */
export const getTest = async (code, viewer) => {
  const { test, owner } = await loadTest(code, viewer);
  const shades = await UserShade.find({ userId: owner._id, 'itemIds.0': { $exists: true } })
    .select('shade')
    .lean();
  const out = {
    code: test.code,
    owner: { ...ownerPreview(owner), shades: shades.map((s) => s.shade) },
    isOwner: Boolean(viewer) && String(viewer._id) === String(owner._id),
    canTake: false,
    lastResult: null,
  };
  // Opens by anyone but the owner, for the launch board (a count, not who). Never fails the request.
  if (!out.isOwner)
    InterlinkedTest.updateOne({ _id: test._id }, { $inc: { opens: 1 } }).catch(() => {});
  if (viewer && !out.isOwner) {
    out.canTake = (await countFilledShades(viewer._id)) > 0;
    const last = await InterlinkedResult.findOne({ testId: test._id, takerId: viewer._id }).lean();
    if (last) out.lastResult = publicResult(last, owner, viewer);
  }
  return out;
};

/** POST /interlinked/:code/take → the result. Notifies the owner (in-app + email). */
export const takeTest = async (code, taker) => {
  const { test, owner } = await loadTest(code, taker);
  if (String(owner._id) === String(taker._id)) {
    throw new ApiError(
      400,
      'Send this link to a friend; you can’t take your own test',
      [],
      'OWN_TEST',
    );
  }
  if ((await countFilledShades(taker._id)) < 1) {
    throw new ApiError(403, 'Fill any shade to take the test', [], 'PROFILE_GATE');
  }
  const match = await getMatch(taker, owner._id);
  const fields = {
    ownerId: owner._id,
    percent: match.percent,
    verdict: verdictFor(match.percent),
    shared: match.shared.slice(0, 8).map(({ title, kind, shade }) => ({ title, kind, shade })),
    reason: match.reasons[0] || '',
  };
  const result = await InterlinkedResult.findOneAndUpdate(
    { testId: test._id, takerId: taker._id },
    { $set: fields, $setOnInsert: { slug: randomCode(14) } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  await Notifications.notify(owner._id, NOTIFICATION_TYPES.INTERLINKED_RESULT, {
    actorId: taker._id,
    data: { resultId: result.slug, percent: result.percent, verdict: result.verdict },
    email: {
      type: EMAIL_TYPES.INTERLINKED_RESULT,
      data: {
        score: `${result.percent}% · ${result.verdict}`,
        path: `/i/${test.code}?r=${result.slug}`,
      },
    },
  });
  const takerUser = await User.findById(taker._id).lean();
  return publicResult(result, owner, takerUser);
};

/** GET /interlinked/results/:slug — public by its unguessable id (it is made to be shared). */
export const getResult = async (slug) => {
  const result = await InterlinkedResult.findOne({ slug: String(slug) }).lean();
  if (!result) throw new ApiError(404, 'Result not found');
  const [owner, taker] = await Promise.all([
    User.findOne({ _id: result.ownerId, isActive: true }).lean(),
    User.findOne({ _id: result.takerId, isActive: true }).lean(),
  ]);
  if (!owner || !taker) throw new ApiError(404, 'Result not found');
  const test = await InterlinkedTest.findById(result.testId).select('code').lean();
  return { ...publicResult(result, owner, taker), code: test?.code || null };
};
