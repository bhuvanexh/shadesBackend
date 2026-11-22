// 005 — connection requests → fist bumps (spec §9, Phase 5).
//   pending  → pending (expires 30 days after it was sent, like any bump)
//   accepted → accepted
//   declined → expired (v3 has no decline; ignoring is silent)
// Then drops the old `connectionrequests` collection. Idempotent: converted pairs are skipped.
import mongoose from 'mongoose';
import FistBump, { BUMP_STATUS, pairKeyOf } from '../../models/FistBump.js';

const STATUS_MAP = {
  pending: BUMP_STATUS.PENDING,
  accepted: BUMP_STATUS.ACCEPTED,
  declined: BUMP_STATUS.EXPIRED,
};

const migration005 = async () => {
  await FistBump.syncIndexes();
  const db = mongoose.connection.db;
  const exists = (await db.listCollections({ name: 'connectionrequests' }).toArray()).length > 0;
  if (!exists) {
    console.log('  no connectionrequests collection; nothing to convert');
    return;
  }
  const old = db.collection('connectionrequests');
  let converted = 0;
  let skipped = 0;
  for await (const req of old.find({})) {
    const status = STATUS_MAP[req.status] || BUMP_STATUS.EXPIRED;
    const pairKey = pairKeyOf(req.fromUserId, req.toUserId);
    const live = status === BUMP_STATUS.PENDING || status === BUMP_STATUS.ACCEPTED;
    if (live && (await FistBump.exists({ pairKey, live: true }))) {
      skipped += 1;
      continue;
    }
    await FistBump.collection.insertOne({
      fromUserId: req.fromUserId,
      toUserId: req.toUserId,
      pairKey,
      note: String(req.note || '').slice(0, 140),
      status,
      live,
      respondedAt: req.respondedAt || null,
      createdAt: req.createdAt || new Date(),
      updatedAt: new Date(),
    });
    converted += 1;
  }
  await old.drop();
  console.log(
    `  converted ${converted} connection request(s) to fist bumps (${skipped} skipped); dropped connectionrequests`,
  );
};

export default migration005;
