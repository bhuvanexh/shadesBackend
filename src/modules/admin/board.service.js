import User from '../../models/User.js';
import UserShade from '../../models/UserShade.js';
import FistBump, { BUMP_STATUS } from '../../models/FistBump.js';
import InterlinkedTest from '../../models/InterlinkedTest.js';
import InterlinkedResult from '../../models/InterlinkedResult.js';
import Event, { EVENT_ORIGIN } from '../../models/Event.js';
import { SHADE_IDS } from '../../constants/shades.js';
import { visibleUserFilter } from '../../services/people/visibility.js';
import { FOUNDING_MAX } from '../../services/people/founding.js';

// The launch board (spec §14): the numbers the owner watches during launch. Each figure is a
// total plus the last 7 days. Demo users never count in production; in development the admin can
// include them, because otherwise the board is empty on seeded data.

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const isProduction = () => (process.env.NODE_ENV || 'development') === 'production';

const pair = async (model, filter, since, dateField = 'createdAt') => {
  const [total, week] = await Promise.all([
    model.countDocuments(filter),
    model.countDocuments({ ...filter, [dateField]: { $gte: since } }),
  ]);
  return { total, week };
};

export const board = async ({ includeDemo = false, now = new Date() } = {}) => {
  const withDemo = includeDemo && !isProduction();
  const since = new Date(now.getTime() - WEEK_MS);
  const real = withDemo ? {} : { isDemo: { $ne: true } };

  // Ids to leave out of everything that isn't a user query (bumps, tests, submissions).
  const demoIds = withDemo
    ? []
    : (await User.find({ isDemo: true }).select('_id').lean()).map((u) => u._id);
  const notDemo = (field) => (demoIds.length ? { [field]: { $nin: demoIds } } : {});

  // Dots lit: the same rule as the globe (location + a filled shade + visible).
  const visible = await User.find({
    ...visibleUserFilter({ now, production: !withDemo }),
    ...real,
  })
    .select('_id createdAt')
    .lean();
  const filledIds = new Set(
    (
      await UserShade.distinct('userId', {
        userId: { $in: visible.map((u) => u._id) },
        'itemIds.0': { $exists: true },
      })
    ).map(String),
  );
  const dots = visible.filter((u) => filledIds.has(String(u._id)));

  const active = { isActive: true, ...real };
  const [guests, google, founding] = await Promise.all([
    pair(User, { ...active, role: 'guest' }, since),
    pair(User, { ...active, role: { $in: ['user', 'admin'] } }, since),
    User.countDocuments({ foundingNumber: { $type: 'number' }, isDemo: { $ne: true } }),
  ]);

  const shadeRows = await UserShade.aggregate([
    { $match: { 'itemIds.0': { $exists: true }, ...notDemo('userId') } },
    {
      $group: {
        _id: '$shade',
        total: { $sum: 1 },
        week: { $sum: { $cond: [{ $gte: ['$createdAt', since] }, 1, 0] } },
      },
    },
  ]);
  const shadeBy = new Map(shadeRows.map((r) => [r._id, r]));

  const [testsCreated, opens, testsCompleted, bumpsSent, bumpsAccepted] = await Promise.all([
    pair(InterlinkedTest, notDemo('ownerId'), since),
    InterlinkedTest.aggregate([
      { $match: notDemo('ownerId') },
      { $group: { _id: null, n: { $sum: '$opens' } } },
    ]),
    pair(InterlinkedResult, { ...notDemo('ownerId'), ...notDemo('takerId') }, since),
    pair(FistBump, { ...notDemo('fromUserId'), ...notDemo('toUserId') }, since),
    pair(
      FistBump,
      { status: BUMP_STATUS.ACCEPTED, ...notDemo('fromUserId'), ...notDemo('toUserId') },
      since,
      'respondedAt',
    ),
  ]);

  const submissionRows = await Event.aggregate([
    { $match: { origin: EVENT_ORIGIN.SUBMISSION, ...notDemo('submittedBy') } },
    {
      $group: {
        _id: '$status',
        total: { $sum: 1 },
        week: { $sum: { $cond: [{ $gte: ['$createdAt', since] }, 1, 0] } },
      },
    },
  ]);
  const submissions = Object.fromEntries(
    submissionRows.map((r) => [r._id, { total: r.total, week: r.week }]),
  );

  return {
    generatedAt: now,
    includesDemo: withDemo,
    dots: { total: dots.length, week: dots.filter((u) => u.createdAt >= since).length },
    founding: { total: founding, max: FOUNDING_MAX },
    accounts: { guests, google },
    shades: Object.fromEntries(
      SHADE_IDS.map((id) => [
        id,
        { total: shadeBy.get(id)?.total || 0, week: shadeBy.get(id)?.week || 0 },
      ]),
    ),
    interlinked: {
      created: testsCreated,
      opened: { total: opens[0]?.n || 0 },
      completed: testsCompleted,
    },
    fistBumps: { sent: bumpsSent, accepted: bumpsAccepted },
    submissions: {
      total: submissionRows.reduce((n, r) => n + r.total, 0),
      week: submissionRows.reduce((n, r) => n + r.week, 0),
      byStatus: submissions,
    },
  };
};
