import 'dotenv/config';
import mongoose from 'mongoose';
import { latLngToCell, cellToLatLng } from 'h3-js';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import CatalogItem from '../src/models/CatalogItem.js';
import { recountItems } from '../src/services/catalog/index.js';
import { AVATAR_IDS, PRONOUN_PRESETS } from '../src/constants/profile.js';
import { SHADES, LIST_MAX } from '../src/constants/shades.js';
import { H3_PERSON_RESOLUTION, NCR_LOCALITIES } from '../src/constants/ncr.js';
import { nearestLocality, pointInRing } from '../src/services/geo/personCell.js';
import { loadUsernames } from '../src/services/demo/loadNames.js';

// Development-only LOAD TEST data for the People globe (Phase 4): throwaway demo users (isDemo,
// demoSet "load", believable usernames like aanya.nights) with cells around the NCR localities and
// shades drawn from the local catalogue with a popularity skew. Never runs in production.
//
//   npm run seed:load              → 1,200 users
//   npm run seed:load -- 5000      → 5,000 users
//   npm run seed:load -- --remove  → delete every load-test user and recount the catalogue
// (this also removes the older load_0001… users, made before usernames became realistic)

const uri = process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
if (
  process.env.NODE_ENV === 'production' ||
  !/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/[a-zA-Z0-9_-]+(?:\?.*)?$/.test(uri)
) {
  throw new Error(
    'Load seeding requires a loopback MONGO_LOCAL_URI and a non-production environment.',
  );
}

// Load-test people: the marker, or the old load_0001… names (made before the marker existed).
const LOAD_FILTER = {
  isDemo: true,
  $or: [{ demoSet: 'load' }, { username: { $regex: '^load_\\d+$' } }],
};
const DEFAULT_COUNT = 1200;

// Deterministic randomness: the same count gives the same people.
const mulberry32 = (seed) => () => {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const rand = mulberry32(20261122);
const pick = (list) => list[Math.floor(rand() * list.length)];
const gaussian = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());

// Zipf-like: early (popular) items are picked far more often than the tail.
const zipfPick = (list) => list[Math.min(list.length - 1, Math.floor(list.length * rand() ** 2.2))];

// Locality weights: central Delhi and Gurugram busier than the edges.
const WEIGHTED = NCR_LOCALITIES.flatMap((loc, i) =>
  Array(i < 8 || loc[0] === 'Gurugram' ? 3 : 1).fill(loc),
);

const randomCell = () => {
  for (;;) {
    const [, lng0, lat0] = pick(WEIGHTED);
    const lng = lng0 + (gaussian() * 2.2) / 98; // ~2.2 km spread
    const lat = lat0 + (gaussian() * 2.2) / 110.5;
    if (!pointInRing(lng, lat)) continue;
    return latLngToCell(lat, lng, H3_PERSON_RESOLUTION);
  }
};

const remove = async () => {
  const users = await User.find(LOAD_FILTER).select('_id').lean();
  const ids = users.map((u) => u._id);
  const shades = await UserShade.find({ userId: { $in: ids } })
    .select('itemIds')
    .lean();
  const touched = shades.flatMap((s) => s.itemIds.map(String));
  await UserShade.deleteMany({ userId: { $in: ids } });
  await User.deleteMany({ _id: { $in: ids } });
  await recountItems(touched);
  console.log(`Removed ${ids.length} load-test user(s) and ${shades.length} shade(s).`);
};

const seed = async (count) => {
  await remove();
  const byKind = {};
  const items = await CatalogItem.find({ provider: { $ne: 'text' } })
    .select('kind userCount')
    .sort({ userCount: -1, _id: 1 })
    .lean();
  items.forEach((item) => (byKind[item.kind] ||= []).push(item._id));

  // Names already in the database (the hand-made demo people, real accounts) are left alone.
  const taken = new Set((await User.find().select('username').lean()).map((u) => u.username));
  const names = loadUsernames(count, rand, taken);

  const now = Date.now();
  const users = [];
  const shadeDocs = [];
  for (let i = 1; i <= count; i += 1) {
    const _id = new mongoose.Types.ObjectId();
    const cell = randomCell();
    const [lat, lng] = cellToLatLng(cell);
    const guest = rand() < 0.25;
    const chosen = Object.keys(SHADES).filter(
      (id) => rand() < { music: 0.75, film: 0.55, books: 0.4 }[id],
    );
    if (!chosen.length) chosen.push('music');
    users.push({
      _id,
      role: guest ? 'guest' : 'user',
      username: names[i - 1],
      avatarId: pick(AVATAR_IDS),
      pronouns: rand() < 0.6 ? pick(PRONOUN_PRESETS) : null,
      location: {
        h3Cell: cell,
        localityName: nearestLocality({ lng, lat }) || 'Delhi NCR',
        updatedAt: new Date(now),
      },
      ageConfirmedAt: new Date(now),
      // A few guests are stale (> 14 days) so the hide rule is exercised.
      lastActiveAt: new Date(now - (guest && rand() < 0.1 ? 20 : rand() * 5) * 86_400_000),
      isDemo: true,
      demoSet: 'load',
      isActive: true,
      unlockedShades: chosen,
    });
    for (const shade of chosen) {
      const lists = {};
      const itemIds = [];
      for (const { id, kind } of SHADES[shade].lists) {
        const pool = byKind[kind] || [];
        const n = Math.min(pool.length, Math.floor(rand() * (LIST_MAX + 1)));
        const picked = new Set();
        while (picked.size < n) picked.add(String(zipfPick(pool)));
        lists[id] = [...picked].map((itemId, r) => ({ itemId, rank: r + 1 }));
        itemIds.push(...picked);
      }
      if (!itemIds.length) {
        const first = SHADES[shade].lists[0];
        const itemId = String(zipfPick(byKind[first.kind]));
        lists[first.id] = [{ itemId, rank: 1 }];
        itemIds.push(itemId);
      }
      shadeDocs.push({ userId: _id, shade, lists, itemIds });
    }
  }
  for (let i = 0; i < users.length; i += 1000) await User.insertMany(users.slice(i, i + 1000));
  for (let i = 0; i < shadeDocs.length; i += 1000)
    await UserShade.insertMany(shadeDocs.slice(i, i + 1000));
  await recountItems(shadeDocs.flatMap((s) => s.itemIds));
  console.log(
    `Created ${users.length} load-test user(s) (${names.slice(0, 4).join(', ')}…) with ${shadeDocs.length} shade(s).`,
  );
  console.log('Remove them with: npm run seed:load -- --remove');
};

await mongoose.connect(uri);
try {
  if (process.argv.includes('--remove')) await remove();
  else await seed(Math.max(1, Math.min(20_000, Number(process.argv[2]) || DEFAULT_COUNT)));
} finally {
  await mongoose.disconnect();
}
