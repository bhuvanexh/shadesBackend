// 003 — v1 shades → v3 shades (spec §5.4, Phase 2).
//
// There are no real users, so v1 shade data is dropped rather than converted: v1 stored free text
// (no catalogue ids), which v3 matching can't use. Hobbies and Mood are retired and Cinema becomes
// Film, which needs no data mapping once the v1 documents are gone.
//   - deletes every UserShade document without v3 `itemIds`
//   - removes retired/renamed ids from users' unlockedShades (cinema, hobbies, mood)
//   - drops v1 indexes that no longer match the schema
// Idempotent.
import mongoose from 'mongoose';

const OBSOLETE_INDEXES = ['labelPool_text', 'shade_1_analysisStatus_1'];
const RETIRED_SHADES = ['cinema', 'hobbies', 'mood'];

const migration003 = async () => {
  const db = mongoose.connection;
  const shades = db.collection('usershades');
  const users = db.collection('users');

  const existing = new Set((await shades.indexes().catch(() => [])).map((i) => i.name));
  for (const name of OBSOLETE_INDEXES) {
    if (existing.has(name)) {
      await shades.dropIndex(name);
      console.log(`  dropped index ${name}`);
    }
  }

  const { deletedCount } = await shades.deleteMany({ itemIds: { $exists: false } });
  console.log(`  deleted ${deletedCount} v1 shade document(s)`);

  // A v1 user's music/books shade is gone too, so their unlocked list is rebuilt from what's left.
  let fixed = 0;
  for await (const user of users.find({}, { projection: { unlockedShades: 1 } })) {
    const kept = await shades.distinct('shade', { userId: user._id });
    const current = user.unlockedShades || [];
    if (current.length !== kept.length || current.some((s) => !kept.includes(s))) {
      await users.updateOne({ _id: user._id }, { $set: { unlockedShades: kept } });
      fixed += 1;
    }
  }
  console.log(
    `  reset unlockedShades for ${fixed} user(s) (retired: ${RETIRED_SHADES.join(', ')})`,
  );
};

export default migration003;
