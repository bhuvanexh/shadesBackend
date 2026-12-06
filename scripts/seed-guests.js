import 'dotenv/config';
import fs from 'node:fs';
import mongoose from 'mongoose';
import { latLngToCell } from 'h3-js';
import { mongoUri } from '../src/config/env.js';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import Area from '../src/models/Area.js';
import CatalogItem from '../src/models/CatalogItem.js';
import { prepareNewProfile } from '../src/modules/users/user.service.js';
import { saveShade } from '../src/modules/shades/shade.service.js';
import { searchCatalog } from '../src/services/catalog/index.js';
import { normalizeText } from '../src/services/catalog/normalize.js';
import { deleteUserCompletely } from '../src/services/users/accountDeletion.js';
import { invalidatePeople } from '../src/modules/people/people.service.js';
import { SHADES } from '../src/constants/shades.js';

// Seed guest dots (owner decision, 2026-12-06; DECISIONS): ~20 made-up guest accounts with filled
// shades so the People globe isn't empty at launch. They are ordinary guests: they go through the
// same profile checks as a real sign-up, can't receive fist bumps (guests can't), and count like
// anyone else. Everything is driven by scripts/data/seed-guests.json.
//
//   node scripts/seed-guests.js                 dry run: what would be created (default)
//   node scripts/seed-guests.js --apply         create the guests that don't exist yet
//   node scripts/seed-guests.js --refresh       mark them active again (guests are hidden after
//                                               14 days without activity and deleted after 90)
//   node scripts/seed-guests.js --remove        delete them all (catalogue counts are recounted)
//   add --allow-remote for any database that isn't on this machine (production)
//
// Only accounts named in the file that are still guests are touched, never anyone else.

const LOOPBACK = /^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//;
const DAY = 24 * 60 * 60 * 1000;
const args = new Set(process.argv.slice(2));
const mode = args.has('--remove')
  ? 'remove'
  : args.has('--refresh')
    ? 'refresh'
    : args.has('--apply')
      ? 'apply'
      : 'dry-run';
const FILE = new URL('./data/seed-guests.json', import.meta.url);
const { guests } = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const log = (...parts) => console.log(...parts);
// A recent "last active" time, a few hours to three days ago, so the dots don't all look alike.
const recently = () => new Date(Date.now() - Math.floor(Math.random() * 3 * DAY) - 2 * 3600_000);

/** An entry for one pick: a catalogue item if we can find it, else typed text. */
const resolvePick = async (kind, pick) => {
  const title = typeof pick === 'string' ? pick : pick.title;
  const by = typeof pick === 'string' ? null : pick.by;
  const want = normalizeText(title);
  const byWant = by ? normalizeText(by) : null;
  const fits = (t, creators = []) =>
    normalizeText(t) === want &&
    (!byWant || creators.some((c) => normalizeText(c).includes(byWant)));

  // 1. Our own catalogue (the music core set, and anything people already picked).
  const local = await CatalogItem.find({
    kind,
    provider: { $ne: 'text' },
    mergedInto: null,
    title: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
  })
    .sort({ userCount: -1, rankScore: -1 })
    .select('provider providerId title creatorNames')
    .limit(10)
    .lean();
  const hit = local.find((i) => fits(i.title, i.creatorNames));
  if (hit)
    return { entry: { provider: hit.provider, providerId: hit.providerId }, how: 'catalogue' };

  // 2. The provider (TMDb, Open Library, MusicBrainz), as the picker does.
  try {
    const live = await Promise.race([
      searchCatalog(kind, by ? `${title} ${by}` : title, { source: 'live' }),
      new Promise((resolve) => setTimeout(() => resolve([]), 6000)),
    ]);
    const found = (live || []).find((i) => normalizeText(i.title) === want);
    if (found)
      return { entry: { provider: found.provider, providerId: found.providerId }, how: 'live' };
  } catch {
    /* fall through to text */
  }

  // 3. Typed text, like "Can't find it? Add as text" ("Title - Artist" for songs and albums).
  return { entry: { text: by ? `${title} - ${by}` : title }, how: 'text' };
};

const areaCell = async (areaKey) => {
  const area = await Area.findOne({ key: areaKey }).select('location label').lean();
  if (!area) throw new Error(`Unknown area ${areaKey}`);
  const [lng, lat] = area.location.coordinates;
  return latLngToCell(lat, lng, 7);
};

/** Backdate the account and its picks so they don't all look a minute old. */
const backdate = async (userId, daysAgo) => {
  const created = new Date(Date.now() - daysAgo * DAY - Math.floor(Math.random() * 12 * 3600_000));
  await User.collection.updateOne(
    { _id: userId },
    { $set: { createdAt: created, ageConfirmedAt: created, lastActiveAt: recently() } },
  );
  const shades = await UserShade.find({ userId }).lean();
  for (const doc of shades) {
    const lists = Object.fromEntries(
      Object.entries(doc.lists || {}).map(([id, entries]) => [
        id,
        entries.map((e) => ({ ...e, addedAt: created })),
      ]),
    );
    await UserShade.collection.updateOne(
      { _id: doc._id },
      { $set: { lists, createdAt: created, updatedAt: created } },
    );
  }
};

const apply = async (guest, { write }) => {
  const existing = await User.findOne({ username: guest.username }).select('_id role').lean();
  if (existing) return log(`  skip  @${guest.username} (exists)`);
  const shadeSummary = [];
  const listsByShade = {};
  for (const [shade, lists] of Object.entries(guest.shades)) {
    listsByShade[shade] = {};
    for (const [listId, picks] of Object.entries(lists)) {
      const kind = SHADES[shade].lists.find((l) => l.id === listId)?.kind;
      if (!kind) throw new Error(`@${guest.username}: unknown list ${shade}.${listId}`);
      listsByShade[shade][listId] = [];
      for (const pick of picks) {
        const { entry, how } = await resolvePick(kind, pick);
        listsByShade[shade][listId].push(entry);
        shadeSummary.push(`${typeof pick === 'string' ? pick : pick.title} (${how})`);
      }
    }
  }
  log(
    `  ${write ? 'add ' : 'would add'}  @${guest.username} · ${guest.areaKey} · ${shadeSummary.join(', ')}`,
  );
  if (!write) return;
  const fields = await prepareNewProfile({
    username: guest.username,
    pronouns: guest.pronouns || null,
    avatarId: guest.avatarId,
    h3Cell: await areaCell(guest.areaKey),
    areaKey: guest.areaKey,
    ageConfirmed: true,
  });
  const user = await User.create({ ...fields, role: 'guest' });
  for (const [shade, lists] of Object.entries(listsByShade))
    await saveShade(user._id, shade, { lists });
  await backdate(user._id, guest.daysAgo || 7);
};

const run = async () => {
  const target = mongoUri.split('@').pop() || mongoUri;
  if (!LOOPBACK.test(mongoUri) && !args.has('--allow-remote')) {
    throw new Error(`Refusing to touch a non-local database (${target}) without --allow-remote.`);
  }
  log(`Seed guests: ${mode} on ${target} (${guests.length} in the file)`);
  await mongoose.connect(mongoUri);
  const names = guests.map((g) => g.username);

  if (mode === 'remove' || mode === 'refresh') {
    // Only accounts from the file that are still guests (one someone upgraded is left alone).
    const found = await User.find({ username: { $in: names }, role: 'guest' })
      .select('_id username')
      .lean();
    for (const u of found) {
      if (mode === 'remove') await deleteUserCompletely(u._id);
      else await User.collection.updateOne({ _id: u._id }, { $set: { lastActiveAt: recently() } });
      log(`  ${mode === 'remove' ? 'removed' : 'refreshed'}  @${u.username}`);
    }
    log(`${found.length} guest(s) ${mode === 'remove' ? 'removed' : 'refreshed'}.`);
  } else {
    for (const guest of guests) {
      try {
        await apply(guest, { write: mode === 'apply' });
      } catch (err) {
        log(`  FAIL  @${guest.username}: ${err.message}`);
      }
    }
    if (mode === 'dry-run') log('Dry run: nothing was written. Add --apply to create them.');
  }
  await invalidatePeople();
  await mongoose.disconnect();
  // Models open Redis and queue connections on import; exit so the shell gets its prompt back.
  setTimeout(() => process.exit(0), 1500);
};

run().catch((err) => {
  console.error('Seed guests failed:', err.message || err);
  process.exit(1);
});
