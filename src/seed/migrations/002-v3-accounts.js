// 002 — v1/v2 accounts → v3 accounts (spec §4, Phase 1).
//
// For local development data only (there are no real users). For each existing user:
//   - location {Point coordinates} → location { h3Cell (res 7), localityName, updatedAt }.
//     The cell is computed here, once, from the stored pin; the coordinates are then removed.
//     Pins outside the NCR hull lose their location (the user can set one later).
//   - seeded accounts (@shades.dev) become isDemo: true (reachable through dev-login only)
//   - username lowercased; avatarId assigned deterministically from the id
//   - socialHandles → socials (twitter → x, website → other; linkedin/snapchat/github dropped)
//   - removed: passwordHash, email (no Google identity yet), locationPlaceName, h3Cells,
//     avatar (S3 uploads), socialHandles, lastSeenAt
// Also drops indexes the old schema created that break the new one: the unique email index
// (many users now have no email) and the 2dsphere index on `location` (no longer GeoJSON).
// Idempotent: documents already migrated are skipped.
import mongoose from 'mongoose';
import { latLngToCell } from 'h3-js';
import { AVATAR_IDS } from '../../constants/profile.js';
import { H3_PERSON_RESOLUTION } from '../../constants/ncr.js';
import { isCellInsideNcr } from '../../services/geo/personCell.js';

const OBSOLETE_INDEXES = ['email_1', 'location_2dsphere'];

const avatarFor = (id) => {
  const hex = String(id);
  const n = parseInt(hex.slice(-6), 16);
  return AVATAR_IDS[n % AVATAR_IDS.length];
};

export const migrateUserDoc = (doc) => {
  if (doc.avatarId && !doc.passwordHash && !doc.locationPlaceName && !doc.h3Cells) return null;

  const $set = {};
  const $unset = {
    passwordHash: '',
    locationPlaceName: '',
    h3Cells: '',
    avatar: '',
    socialHandles: '',
    lastSeenAt: '',
  };

  const coords = doc.location?.coordinates;
  if (Array.isArray(coords) && coords.length === 2) {
    const [lng, lat] = coords;
    const h3Cell = latLngToCell(lat, lng, H3_PERSON_RESOLUTION);
    if (isCellInsideNcr(h3Cell)) {
      const localityName =
        String(doc.locationPlaceName || '')
          .split(',')[0]
          .trim()
          .slice(0, 80) || 'Delhi NCR';
      $set.location = { h3Cell, localityName, updatedAt: doc.updatedAt || new Date() };
    } else {
      $unset.location = '';
    }
  } else if (doc.location && !doc.location.h3Cell) {
    $unset.location = '';
  }

  const isDemo = /@shades\.dev$/i.test(doc.email || '');
  if (!doc.googleSub) $unset.email = '';
  $set.isDemo = Boolean(doc.isDemo || isDemo);
  $set.role = ['guest', 'user', 'admin'].includes(doc.role) ? doc.role : 'user';
  $set.username = String(doc.username || '').toLowerCase();
  $set.avatarId = doc.avatarId || avatarFor(doc._id);
  $set.ageConfirmedAt = doc.ageConfirmedAt || doc.createdAt || new Date();
  $set.lastActiveAt = doc.lastActiveAt || doc.lastSeenAt || doc.updatedAt || new Date();
  if (doc.pronouns === undefined) $set.pronouns = null;
  if (doc.foundingNumber === undefined) $set.foundingNumber = null;
  if (doc.usernameChangedAt === undefined) $set.usernameChangedAt = null;

  const old = doc.socialHandles || {};
  $set.socials = {
    instagram: old.instagram || '',
    letterboxd: '',
    spotify: '',
    goodreads: '',
    discord: old.discord || '',
    x: old.twitter || '',
    other: old.website || '',
  };

  for (const key of Object.keys($set)) delete $unset[key];
  return { $set, $unset };
};

const migration002 = async () => {
  const users = mongoose.connection.collection('users');
  const existing = new Set((await users.indexes()).map((i) => i.name));
  for (const name of OBSOLETE_INDEXES) {
    if (existing.has(name)) {
      await users.dropIndex(name);
      console.log(`  dropped index ${name}`);
    }
  }

  let migrated = 0;
  let skipped = 0;
  const nonDemo = [];
  for await (const doc of users.find({})) {
    const update = migrateUserDoc(doc);
    if (!update) {
      skipped += 1;
      continue;
    }
    await users.updateOne({ _id: doc._id }, update);
    migrated += 1;
    if (!update.$set.isDemo) nonDemo.push(update.$set.username);
  }
  console.log(`  migrated ${migrated} user(s), ${skipped} already on v3`);
  if (nonDemo.length) {
    console.log(
      `  note: ${nonDemo.length} non-demo account(s) have no sign-in method until they are` +
        ` linked to Google or deleted: ${nonDemo.join(', ')}`,
    );
  }
};

export default migration002;
