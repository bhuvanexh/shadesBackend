// 004 — founding dots (spec §7.3, Phase 4).
//   - creates the `founding` counter
//   - builds the unique index on real users' foundingNumber (via the User model)
//   - gives numbers to existing eligible users (Google users/admins, not demo, with a filled
//     shade and no number yet), in the order they first filled a shade, while numbers remain
// Idempotent: users who already have a number keep it; the counter never goes backwards.
import mongoose from 'mongoose';
import User from '../../models/User.js';
import UserShade from '../../models/UserShade.js';
import Counter from '../../models/Counter.js';
import { FOUNDING_COUNTER, FOUNDING_MAX } from '../../services/people/founding.js';

const migration004 = async () => {
  // Demo users created before this index existed may lack isDemo; the partial index needs it.
  await mongoose.connection
    .collection('users')
    .updateMany({ isDemo: { $exists: false } }, { $set: { isDemo: false } });
  await User.syncIndexes();

  const highest = await User.findOne({ foundingNumber: { $type: 'number' }, isDemo: false })
    .sort({ foundingNumber: -1 })
    .select('foundingNumber')
    .lean();
  await Counter.updateOne(
    { _id: FOUNDING_COUNTER },
    { $max: { seq: highest?.foundingNumber || 0 } },
    { upsert: true },
  );

  const firstShadeAt = await UserShade.aggregate([
    { $match: { 'itemIds.0': { $exists: true } } },
    { $group: { _id: '$userId', first: { $min: '$createdAt' } } },
    { $sort: { first: 1, _id: 1 } },
  ]);
  const eligible = await User.find({
    _id: { $in: firstShadeAt.map((row) => row._id) },
    role: { $in: ['user', 'admin'] },
    isDemo: false,
    isActive: true,
    foundingNumber: null,
  })
    .select('_id')
    .lean();
  const eligibleIds = new Set(eligible.map((u) => String(u._id)));

  let given = 0;
  for (const { _id } of firstShadeAt) {
    if (!eligibleIds.has(String(_id))) continue;
    const counter = await Counter.findOneAndUpdate(
      { _id: FOUNDING_COUNTER, seq: { $lt: FOUNDING_MAX } },
      { $inc: { seq: 1 } },
      { returnDocument: 'after' },
    ).lean();
    if (!counter) break;
    await User.updateOne({ _id, foundingNumber: null }, { $set: { foundingNumber: counter.seq } });
    given += 1;
  }
  console.log(`  founding numbers given to ${given} existing user(s)`);
};

export default migration004;
