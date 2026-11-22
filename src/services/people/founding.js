import User from '../../models/User.js';
import Counter from '../../models/Counter.js';

// Founding dots (spec §7.3): the first 100 Google users to complete a shade get numbers 1–100.
// Race-safe without transactions:
//   1. the user is claimed with a conditional update (no number yet, no fresh claim), so the same
//      user saving twice at once can't take two numbers;
//   2. the counter is incremented only while it is under the cap, atomically;
//   3. the number is written and the claim cleared.
// A unique index on real users' foundingNumber is the backstop. Numbers are never reused.

export const FOUNDING_MAX = 100;
export const FOUNDING_COUNTER = 'founding';
const STALE_CLAIM_MS = 60_000; // a crashed claim stops blocking after a minute

const ensureCounter = async () => {
  try {
    await Counter.updateOne(
      { _id: FOUNDING_COUNTER },
      { $setOnInsert: { seq: 0 } },
      { upsert: true },
    );
  } catch (err) {
    if (err.code !== 11000) throw err; // a concurrent upsert created it
  }
};

/**
 * Give the user the next founding number if they are eligible and numbers remain.
 * Call after the user has a filled shade. Returns the number, or null.
 */
export const assignFoundingNumber = async (userId, { now = new Date() } = {}) => {
  const claimed = await User.findOneAndUpdate(
    {
      _id: userId,
      role: { $in: ['user', 'admin'] },
      isDemo: { $ne: true },
      isActive: true,
      foundingNumber: null,
      $or: [
        { foundingClaimAt: null },
        { foundingClaimAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
      ],
    },
    { $set: { foundingClaimAt: now } },
    { projection: { _id: 1 } },
  ).lean();
  if (!claimed) return null;

  try {
    await ensureCounter();
    const counter = await Counter.findOneAndUpdate(
      { _id: FOUNDING_COUNTER, seq: { $lt: FOUNDING_MAX } },
      { $inc: { seq: 1 } },
      { returnDocument: 'after' },
    ).lean();
    if (!counter) return null; // all 100 are taken
    await User.updateOne({ _id: userId }, { $set: { foundingNumber: counter.seq } });
    return counter.seq;
  } finally {
    await User.updateOne({ _id: userId }, { $set: { foundingClaimAt: null } });
  }
};

/** Founding numbers given out so far (real users only). */
export const foundingCount = () =>
  User.countDocuments({ foundingNumber: { $type: 'number' }, isDemo: { $ne: true } });
