import 'dotenv/config';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { latLngToCell } from 'h3-js';
import User from '../src/models/User.js';
import Event from '../src/models/Event.js';
import EventType, { defaultShadeFor } from '../src/models/EventType.js';
import UserShade from '../src/models/UserShade.js';
import CatalogItem, { catalogKey } from '../src/models/CatalogItem.js';
import { normalizeText } from '../src/services/catalog/normalize.js';
import { recountItems } from '../src/services/catalog/index.js';
import { buildDemoPeople } from './seed/demoPeople.js';
import { readFileSync } from 'node:fs';
import { AVATAR_IDS } from '../src/constants/profile.js';
import { H3_PERSON_RESOLUTION } from '../src/constants/ncr.js';

// Demo accounts have no password and no Google identity: they are reachable only through the
// development "log in as demo user" picker (POST /auth/dev-login), which does not exist in
// production. They are marked isDemo so production code paths exclude them (spec §18 rule 7).
// Fixture points become ~1 km cells here, as a real device would do on sign-up.
const demoLocation = ([lng, lat], area) => ({
  h3Cell: latLngToCell(lat, lng, H3_PERSON_RESOLUTION),
  localityName: area,
  updatedAt: new Date(),
});

// Deliberately ignores MONGO_URI: demo credentials and fixtures belong locally.
const uri = process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
if (
  process.env.NODE_ENV === 'production' ||
  !/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/[a-zA-Z0-9_-]+(?:\?.*)?$/.test(uri)
) {
  throw new Error(
    'Demo seeding requires a loopback MONGO_LOCAL_URI and a non-production environment.',
  );
}
const idFor = (key) =>
  new mongoose.Types.ObjectId(
    createHash('sha256')
      .update('shades-local-demo-v1:' + key)
      .digest('hex')
      .slice(0, 24),
  );
const username = 'shades_demo_admin';
const adminId = idFor('admin');
const types = [
  ['Music', 'music', '🎸', '#8b6bff'],
  ['Comedy', 'comedy', '🎤', '#ff7a3d'],
  ['Film & Art', 'film-art', '🎨', '#ff4fa3'],
  ['Books', 'books', '📚', '#1fc7b0'],
  ['Food', 'food', '🍜', '#ffcf1f'],
  ['Move', 'move', '🏃', '#2fcf6a'],
  ['Tech', 'tech', '💻', '#2fa8ff'],
  ['Walks', 'walks', '🏛️', '#e0a060'],
];
// Fictional gatherings at plausible map positions; these are not real listings.
// [title, type slug, area, lng, lat, IST weekdays (0 = Sun), start hour, end hour]
const series = [
  ['Demo Jazz Tuesdays & Saturdays', 'music', 'Hauz Khas', 77.1947, 28.5535, [2, 6], 20, 22.5],
  ['Demo Sunday Heritage Walk', 'walks', 'Mehrauli', 77.1855, 28.5183, [0], 7, 9],
  ['Demo Weekday Book Club', 'books', 'Khan Market', 77.2273, 28.6003, [1, 3, 5], 18.5, 20],
  ['Demo Late Film Club', 'film-art', 'Lodhi', 77.2253, 28.5893, [4, 6], 21, 23.5],
];
const plans = [
  ['Rooftop Jam', 'music', 'Hauz Khas', 77.1945, 28.553, 350],
  ['Indie Unplugged', 'music', 'Connaught Place', 77.219, 28.6325, 250],
  ['Jazz & Chai', 'music', 'Cyber Hub', 77.088, 28.495, 0],
  ['Open Mic Club', 'comedy', 'Saket', 77.215, 28.528, 199],
  ['Laugh Local', 'comedy', 'Sector 18', 77.326, 28.57, 299],
  ['First-Timers Mic', 'comedy', 'Dwarka', 77.06, 28.592, 0],
  ['Sketch & Sip', 'film-art', 'Lodhi Colony', 77.223, 28.583, 499],
  ['Short Film Club', 'film-art', 'Mandi House', 77.233, 28.626, 0],
  ['Clay Play', 'film-art', 'Sushant Lok', 77.079, 28.461, 650],
  ['Quiet Book Club', 'books', 'Khan Market', 77.227, 28.6, 0],
  ['Poetry Corner', 'books', 'Kamla Nagar', 77.202, 28.681, 100],
  ['Swap a Story', 'books', 'Sector 62', 77.365, 28.62, 0],
  ['Street Food Hop', 'food', 'Chandni Chowk', 77.23, 28.655, 300],
  ['Sunday Supper', 'food', 'Greater Kailash', 77.243, 28.549, 800],
  ['Chai & New Faces', 'food', 'Sector 29', 77.067, 28.468, 0],
  ['Park Run Crew', 'move', 'Lodhi Garden', 77.219, 28.593, 0],
  ['Badminton Buddies', 'move', 'Mayur Vihar', 77.303, 28.606, 200],
  ['Stretch Together', 'move', 'Sector 50', 77.362, 28.57, 0],
  ['Build & Brew', 'tech', 'Nehru Place', 77.252, 28.548, 0],
  ['Design Hangout', 'tech', 'Golf Course Road', 77.098, 28.448, 150],
  ['Side Project Club', 'tech', 'Sector 16', 77.314, 28.58, 0],
  ['Heritage Stroll', 'walks', 'Mehrauli', 77.185, 28.521, 200],
  ['Photo Walk', 'walks', 'India Gate', 77.2295, 28.6129, 0],
  ['Birdsong Trail', 'walks', 'Okhla', 77.309, 28.552, 0],
];
// About 60 demo people with v3 shades built from real catalogue fixtures (no network).
const fixtures = JSON.parse(
  readFileSync(new URL('./fixtures/catalog.json', import.meta.url), 'utf8'),
).items;
const demoPeople = buildDemoPeople(fixtures, { count: 60 });
// The first ten keep the ids they had in the earlier demo; the rest are keyed by username.
const personId = (index, profile) =>
  idFor(index < 10 ? 'person-' + index : 'person-' + profile.username);

try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Refuse to take over a username that belongs to a non-demo account.
  const assertFree = async (_id, name) => {
    const existing = await User.findOne({ $or: [{ username: name }, { _id }] }).lean();
    if (existing && (String(existing._id) !== String(_id) || existing.username !== name)) {
      throw new Error('Demo account ' + name + ' conflicts with another account. Nothing changed.');
    }
  };
  await assertFree(adminId, username);
  for (const [index, profile] of demoPeople.entries()) {
    await assertFree(personId(index, profile), profile.username);
  }

  // Fields from the v1/v2 account model, removed if this database predates migration 002.
  const LEGACY_UNSET = {
    email: '',
    passwordHash: '',
    locationPlaceName: '',
    h3Cells: '',
    avatar: '',
    socialHandles: '',
    lastSeenAt: '',
  };
  const demoAccount = (index, extra) => ({
    isDemo: true,
    isActive: true,
    avatarId: AVATAR_IDS[index % AVATAR_IDS.length],
    pronouns: null,
    ageConfirmedAt: new Date('2026-01-01T00:00:00Z'),
    lastActiveAt: new Date(),
    ...extra,
  });

  await User.findOneAndUpdate(
    { _id: adminId },
    {
      $set: demoAccount(23, {
        username,
        role: 'admin',
        location: demoLocation([77.219, 28.6325], 'Connaught Place'),
      }),
      $unset: LEGACY_UNSET,
    },
    { upsert: true, runValidators: true },
  );

  // Catalogue items the demo uses, with their real provider ids (already enriched).
  const itemIdFor = new Map();
  for (const item of fixtures) {
    const key = catalogKey(item.provider, item.kind, item.providerId);
    const doc = await CatalogItem.findOneAndUpdate(
      { key },
      {
        $set: {
          key,
          kind: item.kind,
          provider: item.provider,
          providerId: item.providerId,
          title: item.title,
          subtitle: item.subtitle || '',
          year: item.year ?? null,
          language: item.language || null,
          genres: item.genres || [],
          tags: item.tags || [],
          creatorIds: item.creatorIds || [],
          creatorNames: item.creatorNames || [],
          thumbUrl: item.thumbUrl || null,
          matchKey: item.matchKey || null,
          verified: true,
          enrichedAt: new Date(),
        },
      },
      { upsert: true, new: true },
    );
    itemIdFor.set(key, doc._id);
  }
  const resolveRef = async (kind, ref) => {
    if (ref.text) {
      const norm = normalizeText(ref.text);
      const key = catalogKey('text', kind, norm);
      const doc = await CatalogItem.findOneAndUpdate(
        { key },
        {
          $setOnInsert: {
            key,
            kind,
            provider: 'text',
            providerId: norm,
            title: ref.text,
            verified: false,
            enrichedAt: new Date(),
          },
        },
        { upsert: true, new: true },
      );
      return doc._id;
    }
    return itemIdFor.get(catalogKey(ref.provider, kind, ref.providerId));
  };
  const LIST_KIND = {
    artists: 'artist',
    albums: 'album',
    songs: 'song',
    films: 'film',
    directors: 'director',
    books: 'book',
    authors: 'author',
  };

  let shadeCount = 0;
  const touchedItems = new Set();
  for (const [index, profile] of demoPeople.entries()) {
    const profileId = personId(index, profile);
    await User.findOneAndUpdate(
      { _id: profileId },
      {
        $set: demoAccount(index, {
          username: profile.username,
          role: 'user',
          pronouns: profile.pronouns,
          avatarId: profile.avatarId,
          location: { h3Cell: profile.h3Cell, localityName: profile.area, updatedAt: new Date() },
          unlockedShades: Object.keys(profile.shades),
          // A dozen founding badges so the marker can be seen locally. Demo numbers never count
          // towards the real 100 (the unique index and the counter cover real users only).
          foundingNumber: index < 12 ? index + 1 : null,
        }),
        $unset: LEGACY_UNSET,
      },
      { upsert: true, runValidators: true },
    );
    // Replace this demo person's shades (and drop any older-format ones).
    const old = await UserShade.find({ userId: profileId }).select('itemIds').lean();
    old.forEach((doc) => (doc.itemIds || []).forEach((id) => touchedItems.add(String(id))));
    await UserShade.deleteMany({ userId: profileId, shade: { $nin: Object.keys(profile.shades) } });
    for (const [shade, lists] of Object.entries(profile.shades)) {
      const stored = {};
      const itemIds = [];
      for (const [listId, refs] of Object.entries(lists)) {
        stored[listId] = [];
        for (const ref of refs) {
          const itemId = await resolveRef(LIST_KIND[listId], ref);
          if (!itemId || itemIds.some((id) => String(id) === String(itemId))) continue;
          itemIds.push(itemId);
          stored[listId].push({ itemId, rank: stored[listId].length + 1 });
        }
      }
      itemIds.forEach((id) => touchedItems.add(String(id)));
      await UserShade.findOneAndUpdate(
        { userId: profileId, shade },
        { $set: { lists: stored, itemIds }, $inc: { version: 1 } },
        { upsert: true },
      );
      shadeCount += 1;
    }
  }
  await recountItems([...touchedItems]);

  const typeIds = new Map();
  for (const [index, [name, slug, emoji, color]] of types.entries()) {
    // Preserve admin edits to existing master data.
    const type = await EventType.findOneAndUpdate(
      { slug },
      {
        $setOnInsert: {
          name,
          slug,
          emoji,
          color,
          shade: defaultShadeFor(slug),
          sortOrder: (index + 1) * 10,
          active: true,
        },
      },
      { upsert: true, returnDocument: 'after', runValidators: true },
    );
    if (!type.active)
      throw new Error('Enable the event type "' + name + '" before seeding demo events.');
    typeIds.set(slug, type._id);
  }
  const now = Date.now();
  const istOffset = 330 * 60_000;
  const midnight = Math.floor((now + istOffset) / 86_400_000) * 86_400_000 - istOffset;
  const dayEnd = midnight + 86_400_000 - 1;
  const remaining = dayEnd - now;
  let ongoing = 0;
  for (const [index, [title, slug, area, lng, lat, amount]] of plans.entries()) {
    const _id = idFor('event-' + index);
    const existing = await Event.findById(_id);
    if (existing && String(existing.createdBy) !== String(adminId))
      throw new Error('Demo event ID collision; refusing to replace another author’s event.');
    const isOngoing = index % 3 === 0;
    if (isOngoing) ongoing++;
    const startsAt = isOngoing
      ? Math.max(midnight, now - 45 * 60_000)
      : now + remaining * (0.1 + (index / plans.length) * 0.65);
    const endsAt = Math.min(
      dayEnd,
      isOngoing
        ? now + Math.min(remaining * 0.65, 150 * 60_000)
        : startsAt + Math.min(remaining * 0.2, 120 * 60_000),
    );
    await Event.findOneAndUpdate(
      { _id },
      {
        $set: {
          title,
          type: typeIds.get(slug),
          area,
          description:
            'Demo event — a fictional gathering for exploring Shades. ' +
            title +
            ' is a relaxed way to meet people around ' +
            area +
            '. Come solo or bring a friend. This is sample data, not a real booking.',
          venueName:
            'Demo ' +
            (slug === 'walks' || slug === 'move' ? 'Meetup Point' : 'Social Space') +
            ' · ' +
            area,
          startsAt: new Date(startsAt),
          endsAt: new Date(endsAt),
          location: { type: 'Point', coordinates: [lng, lat] },
          price: { kind: amount ? 'paid' : 'free', amountInr: amount || null },
          sourceUrl: '',
          status: 'published',
          origin: 'admin',
          recurrence: null,
          exceptions: [],
          createdBy: adminId,
        },
      },
      { upsert: true, runValidators: true },
    );
  }

  // Weekly demo series (Phase 8): something on Tomorrow and This weekend whatever the day.
  // Their descriptions start "Demo series" so the smoke test can tell them from today's plans.
  const firstDay = new Date(midnight - 7 * 86_400_000); // started a week ago (IST midnight)
  const atIst = (hours) => new Date(firstDay.getTime() + hours * 3_600_000);
  for (const [index, [title, slug, area, lng, lat, weekdays, from, to]] of series.entries()) {
    const _id = idFor('series-' + index);
    const existing = await Event.findById(_id);
    if (existing && String(existing.createdBy) !== String(adminId))
      throw new Error('Demo event ID collision; refusing to replace another author’s event.');
    await Event.findOneAndUpdate(
      { _id },
      {
        $set: {
          title,
          type: typeIds.get(slug),
          area,
          description:
            'Demo series — a fictional weekly meetup for exploring Shades. This is sample data.',
          venueName: 'Demo Social Space · ' + area,
          startsAt: atIst(from),
          endsAt: atIst(to),
          recurrence: { weekdays, until: null },
          exceptions: [],
          location: { type: 'Point', coordinates: [lng, lat] },
          price: { kind: 'free', amountInr: null },
          sourceUrl: '',
          status: 'published',
          origin: 'admin',
          createdBy: adminId,
        },
      },
      { upsert: true, runValidators: true },
    );
  }
  console.log(
    'Local demo ready: ' +
      plans.length +
      ' events (' +
      ongoing +
      ' ongoing, ' +
      (plans.length - ongoing) +
      ' upcoming), ' +
      series.length +
      ' weekly series, 8 event types, ' +
      demoPeople.length +
      ' demo people with ' +
      shadeCount +
      ' filled shades.',
  );
  console.log('Date (IST): ' + new Date(now + istOffset).toISOString().slice(0, 10));
  console.log(
    'Sign in with "Log in as demo user" on the sign-in sheet (development only). Admin: @' +
      username,
  );
  console.log('Rerun npm run seed:demo on another day to refresh today’s demo events.');
} catch (error) {
  console.error('Demo seed failed: ' + error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
