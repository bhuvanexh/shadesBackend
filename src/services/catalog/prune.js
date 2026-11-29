// One-off cleanup of obscure artists from the music index (spec §5.5, Phase 12).
//
// The import has no listener floor, so it also pulled in many artists nobody has heard of. This
// removes global artists that are weak on every signal we have, in two steps:
//   plan  — judge every candidate and write the decisions to a file (nothing is changed);
//   apply — re-check each decision and delete, after saving the removed items to a backup file.
// Anything a user has picked is never touched, and nothing here runs on a schedule.
import fs from 'node:fs';
import { EJSON } from 'bson';
import mongoose from 'mongoose';
import CatalogItem from '../../models/CatalogItem.js';
import CatalogImportArtist from '../../models/CatalogImportArtist.js';
import CatalogMatchReview from '../../models/CatalogMatchReview.js';
import UserShade from '../../models/UserShade.js';
import * as realSignals from './signals.js';

const PREFIX = 'musicbrainz:artist:';

// Areas where an artist may well be Indian or South Asian but missing from Wikipedia, YouTube and
// ListenBrainz alike: never judged here. Artists with no area on MusicBrainz are skipped too.
export const SOUTH_ASIA = new Set([
  'India',
  'Pakistan',
  'Bangladesh',
  'Sri Lanka',
  'Nepal',
  'Bhutan',
  'Maldives',
  'Afghanistan',
]);

// MusicBrainz sometimes gives a city or region as the area ("Chennai", "Punjab", "Chicago"). Only
// an area that is a country name is judged; anything else could be South Asian, so it is kept.
const COUNTRIES = (() => {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const out = new Set();
  for (let a = 65; a <= 90; a += 1) {
    for (let b = 65; b <= 90; b += 1) {
      const code = String.fromCharCode(a, b);
      try {
        const name = names.of(code);
        if (name && name !== code) out.add(name);
      } catch {
        /* not a region code */
      }
    }
  }
  return out;
})();
export const isCountry = (area) => COUNTRIES.has(area);

// An artist is kept if any one of these is met. (Owner-approved, 29 Nov 2026; the listener bar was
// raised from 5,000 to 20,000 the same day, with the YouTube and Wikipedia checks as the rescue.)
export const RULES = {
  listeners: 20_000, // ListenBrainz listeners
  subs: 10_000, // YouTube subscribers of their channel
  hiddenChannelViews: 5_000_000, // channel views, when the channel hides its subscribers
  wikiViews: 5_000, // English Wikipedia views in the last 12 months
};

// The tail trim: mid-level and small global artists keep only their best albums and songs.
// Famous artists (any one of the `famous*` signals) and Indian-linked artists are left whole.
export const TRIM = {
  albums: 7,
  songs: 20,
  famousListeners: 100_000,
  famousSubs: 1_000_000,
  famousWikiViews: 500_000,
};
export const isFamous = (f, trim = TRIM) =>
  (f.listeners || 0) >= trim.famousListeners ||
  (f.subs || 0) >= trim.famousSubs ||
  (f.wikiViews || 0) >= trim.famousWikiViews;

// Entries that aren't artists: MusicBrainz's special "Traditional" and dummy names.
export const PLACEHOLDER_MBIDS = new Set([
  '9be7f096-97ec-4615-8957-8d40b5dcbc41', // Traditional
  'a29d39f5-8ca0-427b-ab52-d6a727236ab1', // Jane Doe
]);
export const PLACEHOLDER_NAME =
  /^(traditional|\[.*\]|various artists?|unknown( artist)?|anonymous|jane doe|john doe)$/i;
export const isPlaceholder = (artist) =>
  PLACEHOLDER_MBIDS.has(artist.mbid) || PLACEHOLDER_NAME.test((artist.name || '').trim());

/**
 * The decision for one artist from what we know about them. Pure.
 * facts: { mbid, name, area, protectedBy, listeners, checked, hasChannel, subs, hidden,
 *          channelViews, wikiViews }
 * → { remove, reason }
 */
export const decide = (facts, rules = RULES) => {
  if (isPlaceholder(facts)) return { remove: true, reason: 'placeholder' };
  if (facts.protectedBy) return { remove: false, reason: facts.protectedBy };
  if (!facts.area) return { remove: false, reason: 'area-unknown' };
  if (SOUTH_ASIA.has(facts.area)) return { remove: false, reason: 'south-asia' };
  if (!isCountry(facts.area)) return { remove: false, reason: 'area-not-a-country' };
  if ((facts.listeners || 0) >= rules.listeners) return { remove: false, reason: 'listeners' };
  // A failed lookup is never a reason to remove.
  if (!facts.checked) return { remove: false, reason: 'unchecked' };
  if (facts.subs != null && facts.subs >= rules.subs) return { remove: false, reason: 'youtube' };
  if (facts.hidden && (facts.channelViews || 0) >= rules.hiddenChannelViews) {
    return { remove: false, reason: 'youtube-views' };
  }
  if ((facts.wikiViews || 0) >= rules.wikiViews) return { remove: false, reason: 'wikipedia' };
  return { remove: true, reason: 'obscure' };
};

/** Artists to keep for reasons the signals can't see: ours, picked, or tied to Indian music. */
const protections = async () => {
  const rows = await CatalogImportArtist.find({ status: 'done' }).lean();
  const indianIds = new Set(
    rows
      .filter((r) => r.region === 'in' || r.source === 'seed' || r.source === 'admin')
      .map((r) => r.mbid),
  );

  // One pass over the imported items: picks per primary artist, and who is credited next to an
  // Indian artist (collaborators of Indian artists are often diaspora acts or missing from
  // Wikipedia, so they stay).
  const picked = new Map();
  const withIndian = new Set();
  const cursor = CatalogItem.find({ source: 'import' })
    .select('creatorIds userCount boost')
    .lean()
    .cursor();
  for await (const item of cursor) {
    const ids = (item.creatorIds || []).map((c) => c.replace(PREFIX, ''));
    const primary = ids[0];
    if (primary && ((item.userCount || 0) > 0 || (item.boost || 0) > 0)) {
      picked.set(primary, (picked.get(primary) || 0) + 1);
    }
    if (ids.some((id) => indianIds.has(id))) ids.forEach((id) => withIndian.add(id));
  }
  const reviewed = new Set(
    (
      await CatalogMatchReview.find({ status: 'pending' }).select('candidates.itemId').lean()
    ).flatMap((r) => (r.candidates || []).map((c) => String(c.itemId)).filter(Boolean)),
  );
  return { rows, indianIds, picked, withIndian, reviewed };
};

const batches = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

/** An artist's albums and songs past the best `TRIM` ones (by listeners); never ones in use. */
const tailOf = async (mbid, trim = TRIM) => {
  const items = await CatalogItem.find({
    source: 'import',
    kind: { $in: ['album', 'song'] },
    'creatorIds.0': `${PREFIX}${mbid}`,
  })
    .select('kind popularity userCount boost')
    .sort({ popularity: -1 })
    .lean();
  const tail = (kind, keep) =>
    items
      .filter((i) => i.kind === kind)
      .slice(keep)
      .filter((i) => !(i.userCount > 0) && !(i.boost > 0))
      .map((i) => String(i._id));
  return { albums: tail('album', trim.albums), songs: tail('song', trim.songs) };
};

/**
 * Signals remembered in `cache` ({ wd: {}, views: {} }), so a run that is stopped or fails halfway
 * resumes instead of starting over (a full plan is half an hour of lookups). `save` is called as
 * the cache grows. Wraps the real signals; nothing about the decisions changes.
 */
export const cachedSignals = (signals, cache, save = () => {}) => {
  let fresh = 0;
  return {
    ...signals,
    wikidataFor: async (mbids) => {
      const missing = mbids.filter((m) => !(m in cache.wd));
      if (missing.length) {
        const found = await signals.wikidataFor(missing);
        for (const m of missing) {
          cache.wd[m] = found.get(m) || { youtubeId: null, enTitle: null, wikis: 0 };
        }
        save();
      }
      return new Map(mbids.map((m) => [m, cache.wd[m]]));
    },
    wikipediaViews: async (title, ...rest) => {
      if (title in cache.views) return cache.views[title];
      const views = await signals.wikipediaViews(title, ...rest);
      cache.views[title] = views;
      fresh += 1;
      if (fresh % 25 === 0) save();
      return views;
    },
  };
};

/** Judge every done artist. Writes nothing to the database. Returns the plan. */
export const buildPlan = async ({ signals = realSignals, rules = RULES, log = () => {} } = {}) => {
  const { rows, indianIds, picked, withIndian } = await protections();
  const artistItems = new Map(
    (
      await CatalogItem.find({ kind: 'artist', source: 'import' })
        .select('providerId subtitle userCount boost')
        .lean()
    ).map((a) => [a.providerId, a]),
  );

  const facts = new Map();
  for (const row of rows) {
    const artist = artistItems.get(row.mbid);
    let protectedBy = null;
    if (row.source === 'seed' || row.source === 'admin') protectedBy = 'starter-or-admin';
    else if (indianIds.has(row.mbid)) protectedBy = 'indian-artist';
    else if (picked.has(row.mbid) || (artist?.userCount || 0) > 0 || (artist?.boost || 0) > 0) {
      protectedBy = 'picked';
    } else if (withIndian.has(row.mbid)) protectedBy = 'credited-with-indian-artist';
    facts.set(row.mbid, {
      mbid: row.mbid,
      name: row.name,
      area: artist?.subtitle || '',
      listeners: row.popularity || 0,
      items: row.items || 0,
      protectedBy,
      checked: false,
    });
  }
  log(`${rows.length} imported artists`);

  // Artists we can judge at all (no protection, a known country outside South Asia) and who aren't
  // famous on ListenBrainz alone need the slow lookups: for removal and for the tail trim.
  const judgeable = (f) =>
    !f.protectedBy && !isPlaceholder(f) && f.area && !SOUTH_ASIA.has(f.area) && isCountry(f.area);
  const candidates = [...facts.values()].filter(
    (f) => judgeable(f) && f.listeners < Math.max(rules.listeners, TRIM.famousListeners),
  );
  log(`${candidates.length} artists to look up`);

  const wd = new Map();
  let n = 0;
  for (const batch of batches(candidates, 100)) {
    try {
      for (const [mbid, w] of await signals.wikidataFor(batch.map((f) => f.mbid))) wd.set(mbid, w);
      for (const f of batch) f.checked = true;
    } catch (err) {
      log(`Wikidata batch failed (those artists are kept): ${err.message}`);
    }
    n += batch.length;
    if (n % 500 < 100) log(`wikidata ${n}/${candidates.length}`);
  }

  const refs = candidates
    .filter((f) => f.checked && wd.get(f.mbid)?.youtubeId)
    .map((f) => ({ mbid: f.mbid, ref: { id: wd.get(f.mbid).youtubeId } }));
  const stats = new Map();
  try {
    for (const [id, s] of await signals.youtubeStats(refs.map((r) => r.ref))) stats.set(id, s);
  } catch (err) {
    log(`YouTube lookup failed (artists with a channel are kept): ${err.message}`);
    for (const r of refs) facts.get(r.mbid).checked = false;
  }
  for (const r of refs) {
    const s = stats.get(r.ref.id);
    const f = facts.get(r.mbid);
    if (!s) continue;
    f.subs = s.subs;
    f.hidden = s.hidden || s.subs == null;
    f.channelViews = s.views;
  }

  // Page views only for those the other signals haven't already settled (a channel with a million
  // subscribers is famous without them).
  const needViews = candidates.filter((f) => {
    if (!f.checked || !wd.get(f.mbid)?.enTitle) return false;
    return (f.subs || 0) < TRIM.famousSubs;
  });
  log(`${needViews.length} artists need Wikipedia page views`);
  let v = 0;
  for (const f of needViews) {
    try {
      f.wikiViews = await signals.wikipediaViews(wd.get(f.mbid).enTitle);
    } catch (err) {
      f.checked = false; // keep: we couldn't tell
      log(`page views failed for ${f.name}: ${err.message}`);
    }
    v += 1;
    if (v % 200 === 0) log(`page views ${v}/${needViews.length}`);
  }

  const remove = [];
  const kept = {};
  const trim = [];
  for (const f of facts.values()) {
    const d = decide(f, rules);
    if (!d.remove && judgeable(f) && f.checked && !isFamous(f)) {
      const cut = await tailOf(f.mbid);
      if (cut.albums.length || cut.songs.length) {
        trim.push({ mbid: f.mbid, name: f.name, listeners: f.listeners, ...cut });
      }
    }
    if (d.remove) {
      remove.push({
        mbid: f.mbid,
        name: f.name,
        area: f.area,
        reason: d.reason,
        listeners: f.listeners,
        items: f.items,
        subs: f.subs ?? null,
        wikiViews: f.wikiViews ?? null,
      });
    } else kept[d.reason] = (kept[d.reason] || 0) + 1;
  }
  return {
    generatedAt: new Date().toISOString(),
    rules,
    artists: rows.length,
    kept,
    remove,
    removeItems: remove.reduce((sum, a) => sum + a.items, 0),
    trimRules: TRIM,
    trim,
    trimItems: trim.reduce((sum, a) => sum + a.albums.length + a.songs.length, 0),
  };
};

/** The imported items that belong to one artist (the artist item and their own songs/albums). */
const itemsOf = (mbid) => ({
  source: 'import',
  $or: [{ kind: 'artist', providerId: mbid }, { 'creatorIds.0': `${PREFIX}${mbid}` }],
});

/**
 * Delete what the plan says, re-checking at the moment of deletion that nobody picked the item.
 * Removed items are written to `backupFile` first (one EJSON document per line, so dates and ids survive).
 */
export const applyPlan = async (plan, { backupFile, log = () => {} } = {}) => {
  if (!backupFile) throw new Error('A backup file is required.');
  fs.writeFileSync(backupFile, '');
  const referenced = new Set(
    (await CatalogMatchReview.find({}).select('candidates.itemId').lean()).flatMap((r) =>
      (r.candidates || []).map((c) => String(c.itemId)).filter(Boolean),
    ),
  );
  const mergedTargets = new Set((await CatalogItem.distinct('mergedInto')).map(String));
  const totals = { artists: 0, items: 0, skippedPicked: 0 }; // skippedPicked counts artists kept

  for (const chunk of batches(plan.remove, 100)) {
    for (const a of chunk) {
      const items = await CatalogItem.find(itemsOf(a.mbid)).lean();
      if (!items.length) {
        await CatalogImportArtist.updateOne({ mbid: a.mbid }, { $set: { status: 'removed' } });
        continue;
      }
      const ids = items.map((i) => i._id);
      const live = new Set(
        (await UserShade.distinct('itemIds', { itemIds: { $in: ids } })).map(String),
      );
      const doomed = items.filter(
        (i) =>
          !live.has(String(i._id)) &&
          !(i.userCount > 0) &&
          !(i.boost > 0) &&
          !referenced.has(String(i._id)) &&
          !mergedTargets.has(String(i._id)),
      );
      // Anything of theirs still in use keeps the whole artist, so nothing is left half-removed.
      if (doomed.length < items.length) {
        totals.skippedPicked += 1;
        continue;
      }
      fs.appendFileSync(backupFile, `${doomed.map((i) => EJSON.stringify(i)).join('\n')}\n`);
      await CatalogItem.deleteMany({ _id: { $in: doomed.map((i) => i._id) } });
      totals.items += doomed.length;
      await CatalogImportArtist.updateOne(
        { mbid: a.mbid },
        { $set: { status: 'removed', items: 0 } },
      );
      totals.artists += 1;
    }
    log(`removed ${totals.artists} artists, ${totals.items} items so far`);
  }

  // The tail trim: the same checks per item, then delete.
  totals.trimmed = 0;
  for (const t of plan.trim || []) {
    const ids = [...t.albums, ...t.songs].map((id) => new mongoose.Types.ObjectId(id));
    if (!ids.length) continue;
    const live = new Set(
      (await UserShade.distinct('itemIds', { itemIds: { $in: ids } })).map(String),
    );
    const docs = (await CatalogItem.find({ _id: { $in: ids }, source: 'import' }).lean()).filter(
      (i) =>
        !live.has(String(i._id)) &&
        !(i.userCount > 0) &&
        !(i.boost > 0) &&
        !referenced.has(String(i._id)) &&
        !mergedTargets.has(String(i._id)),
    );
    if (!docs.length) continue;
    fs.appendFileSync(backupFile, `${docs.map((i) => EJSON.stringify(i)).join('\n')}\n`);
    await CatalogItem.deleteMany({ _id: { $in: docs.map((i) => i._id) } });
    await CatalogImportArtist.updateOne({ mbid: t.mbid }, { $inc: { items: -docs.length } });
    totals.trimmed += docs.length;
  }
  log(`trimmed ${totals.trimmed} tail items`);
  return totals;
};

/** Put the items in a backup file back and return their artists to the work list as done. */
export const restoreBackup = async (backupFile) => {
  const docs = fs
    .readFileSync(backupFile, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      return EJSON.parse(line);
    });
  let restored = 0;
  for (const part of batches(docs, 500)) {
    try {
      const res = await CatalogItem.collection.insertMany(part, { ordered: false });
      restored += res.insertedCount;
    } catch (err) {
      restored += err.result?.insertedCount ?? err.insertedCount ?? 0; // skip ones already back
    }
  }
  const mbids = [
    ...new Set(
      docs
        .map((d) => (d.kind === 'artist' ? d.providerId : d.creatorIds?.[0]?.replace(PREFIX, '')))
        .filter(Boolean),
    ),
  ];
  await CatalogImportArtist.updateMany(
    { mbid: { $in: mbids }, status: 'removed' },
    { $set: { status: 'done' } },
  );
  return { restored, artists: mbids.length };
};
