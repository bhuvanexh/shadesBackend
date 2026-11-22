import mongoose from 'mongoose';

// Idempotent migration for the March 2026 location + social overhaul.
//
// Schema change summary:
//   - locationLabel              → locationPlaceName
//   - locationGranularity        → REMOVED
//   - locationVisibleToAll       → REMOVED
//   - socialLinks { instagram?: URL, twitter?: URL, website?: URL, other?: URL }
//                               → socialHandles { instagram?, twitter?, discord?,
//                                                 linkedin?, snapchat?, github?, website? }
//     (URL → handle extraction for instagram + twitter; website preserved verbatim;
//     `other` is dropped — the new schema doesn't have a generic slot.)
//
// Safe to run multiple times: every operation is conditional on the OLD
// field still being present.

const extractHandleFromUrl = (url, host) => {
  if (!url || typeof url !== 'string') return '';
  // Allow either a full URL or a bare slug — defensive against historic
  // free-form values.
  const match = url.match(new RegExp(`${host}/([^/?#]+)`, 'i'));
  if (match) return match[1];
  if (/^https?:\/\//i.test(url)) return ''; // a different host slipped in
  return url.trim().replace(/^@+/, '');
};

const migrateOne = (doc) => {
  const $set = {};
  const $unset = {};

  if (doc.locationLabel && !doc.locationPlaceName) {
    $set.locationPlaceName = doc.locationLabel;
  }
  if (doc.locationLabel !== undefined) $unset.locationLabel = '';
  if (doc.locationGranularity !== undefined) $unset.locationGranularity = '';
  if (doc.locationVisibleToAll !== undefined) $unset.locationVisibleToAll = '';

  const oldSocial = doc.socialLinks || {};
  const hasOldSocial =
    oldSocial.instagram || oldSocial.twitter || oldSocial.website || oldSocial.other;
  if (hasOldSocial && !doc.socialHandles) {
    $set.socialHandles = {
      instagram: extractHandleFromUrl(oldSocial.instagram, 'instagram\\.com'),
      twitter:
        extractHandleFromUrl(oldSocial.twitter, 'twitter\\.com') ||
        extractHandleFromUrl(oldSocial.twitter, 'x\\.com'),
      website: oldSocial.website || '',
    };
  }
  if (doc.socialLinks !== undefined) $unset.socialLinks = '';

  const ops = {};
  if (Object.keys($set).length) ops.$set = $set;
  if (Object.keys($unset).length) ops.$unset = $unset;
  return ops;
};

export default async function migrate() {
  const users = mongoose.connection.collection('users');
  const cursor = users.find({
    $or: [
      { locationLabel: { $exists: true } },
      { locationGranularity: { $exists: true } },
      { locationVisibleToAll: { $exists: true } },
      { socialLinks: { $exists: true } },
    ],
  });

  let touched = 0;
  let skipped = 0;
  for await (const doc of cursor) {
    const ops = migrateOne(doc);
    if (!Object.keys(ops).length) {
      skipped++;
      continue;
    }
    await users.updateOne({ _id: doc._id }, ops);
    touched++;
  }

  console.log(`[001-location-overhaul] migrated ${touched} user(s), skipped ${skipped}`);
}
