import 'dotenv/config';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { latLngToCell } from 'h3-js';
import User from '../src/models/User.js';
import Event from '../src/models/Event.js';
import OrganizingGroup from '../src/models/OrganizingGroup.js';
import EventType, { defaultShadeFor } from '../src/models/EventType.js';
import UserShade from '../src/models/UserShade.js';
import CatalogItem, { catalogKey } from '../src/models/CatalogItem.js';
import { normalizeText } from '../src/services/catalog/normalize.js';
import { recountItems } from '../src/services/catalog/index.js';
import { buildDemoPeople } from './seed/demoPeople.js';
import { readFileSync } from 'node:fs';
import { AVATAR_IDS } from '../src/constants/profile.js';
import { H3_PERSON_RESOLUTION } from '../src/constants/ncr.js';
import {
  DEMO_PLANS,
  DEMO_SERIES,
  DEMO_TYPES,
  isLoopbackUri,
  writeDemoEvents,
  writeDemoGroups,
} from '../src/services/demo/demoEvents.js';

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
if (process.env.NODE_ENV === 'production' || !isLoopbackUri(uri)) {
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
// Event types, weekly series and one-off plans live in src/services/demo/demoEvents.js, shared
// with the dev-only refresh that `npm run dev:local` runs on start.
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
  for (const [index, [name, slug, emoji, color]] of DEMO_TYPES.entries()) {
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
  const now = new Date();
  const groupIds = await writeDemoGroups(OrganizingGroup);
  const written = await writeDemoEvents(Event, typeIds, now, groupIds);
  const ongoing = written.ongoing;
  console.log(
    'Local demo ready: ' +
      DEMO_PLANS.length +
      ' events (' +
      ongoing +
      ' on now, the rest later today, tomorrow and at the weekend), ' +
      DEMO_SERIES.length +
      ' weekly series, 8 event types, ' +
      demoPeople.length +
      ' demo people with ' +
      shadeCount +
      ' filled shades.',
  );
  console.log('Date (IST): ' + new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10));
  console.log(
    'Sign in with "Log in as demo user" on the sign-in sheet (development only). Admin: @' +
      username,
  );
  console.log('npm run dev:local re-dates the demo events around today each time it starts.');
} catch (error) {
  console.error('Demo seed failed: ' + error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
