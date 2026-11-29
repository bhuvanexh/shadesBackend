// Give MusicBrainz albums and songs Apple's cover when Apple has the same one (Phase 12d).
// Same item = same cleaned title and main artist (sameItemElsewhere). Three entry points:
//   - plan / apply: a one-off pass over what is already stored (scripts/catalog-covers.js),
//   - upgradeTwinCovers: during imports and admin adds, when an Apple hit meets its MusicBrainz twin.
// Only the cover changes; the item keeps its provider, key, picks and boost.
import CatalogItem from '../../models/CatalogItem.js';
import { cleanTitle, normalizeText } from './normalize.js';
import { isAppleCover, needsBetterCover } from './covers.js';
import { sameItemElsewhere } from './index.js';

const KINDS = ['album', 'song'];
const candidateFilter = () => ({
  kind: { $in: KINDS },
  provider: 'musicbrainz',
  verified: true,
  mergedInto: null,
  ...needsBetterCover(),
});

/** Apple's cover for the same album or song, or null. */
export const appleCoverFor = async (item) => {
  const same = await sameItemElsewhere({
    kind: item.kind,
    title: item.title,
    creatorNames: item.creatorNames,
    provider: item.provider,
  });
  return same?.provider === 'itunes' && isAppleCover(same.thumbUrl) ? same.thumbUrl : null;
};

/**
 * What the one-off pass would change. → { total, slow, plan: [{ id, kind, title, artist, from, to }] }
 * `total` = MusicBrainz albums and songs with a missing or slow cover; `plan` = those Apple can fix.
 */
export const planCoverUpgrades = async ({ limit = Infinity } = {}) => {
  const plan = [];
  const total = await CatalogItem.countDocuments(candidateFilter());
  const cursor = CatalogItem.find(candidateFilter())
    .select('kind title creatorNames provider thumbUrl')
    .lean()
    .cursor();
  for await (const item of cursor) {
    const to = await appleCoverFor(item);
    if (to) {
      plan.push({
        id: item._id,
        kind: item.kind,
        title: item.title,
        artist: item.creatorNames?.[0] || '',
        from: item.thumbUrl || null,
        to,
      });
      if (plan.length >= limit) break;
    }
  }
  return { total, plan };
};

/** Write a plan. Each row only applies if the cover is still what the plan saw. → rows changed. */
export const applyCoverUpgrades = async (plan) => {
  if (!plan.length) return 0;
  const res = await CatalogItem.bulkWrite(
    plan.map((p) => ({
      updateOne: {
        filter: { _id: p.id, thumbUrl: p.from },
        update: { $set: { thumbUrl: p.to } },
      },
    })),
    { ordered: false },
  );
  return res.modifiedCount;
};

/** Put the old covers back (the file `apply` saved). */
export const restoreCovers = async (rows) => {
  if (!rows.length) return 0;
  const res = await CatalogItem.bulkWrite(
    rows.map((r) => ({
      updateOne: { filter: { _id: r.id, thumbUrl: r.to }, update: { $set: { thumbUrl: r.from } } },
    })),
    { ordered: false },
  );
  return res.modifiedCount;
};

/**
 * Apple hits that met a MusicBrainz twin with a missing or slow cover: give the twin Apple's.
 * Called where an import skips a song or album someone already picked from MusicBrainz.
 */
export const upgradeTwinCovers = async (hits) => {
  let changed = 0;
  for (const hit of hits) {
    if (!KINDS.includes(hit.kind) || !isAppleCover(hit.thumbUrl)) continue;
    const clean = cleanTitle(hit.kind, hit.title);
    const artist = normalizeText(hit.creatorNames?.[0] || '');
    if (!clean || !artist) continue;
    // eslint-disable-next-line no-await-in-loop -- a handful of rows per artist
    const twins = await CatalogItem.find({
      kind: hit.kind,
      cleanTitle: clean,
      provider: 'musicbrainz',
      verified: true,
      mergedInto: null,
      ...needsBetterCover(),
    })
      .select('creatorNames')
      .lean();
    const ids = twins
      .filter((t) => normalizeText(t.creatorNames?.[0] || '') === artist)
      .map((t) => t._id);
    if (ids.length) {
      // eslint-disable-next-line no-await-in-loop
      const res = await CatalogItem.updateMany(
        { _id: { $in: ids } },
        { $set: { thumbUrl: hit.thumbUrl } },
      );
      changed += res.modifiedCount;
    }
  }
  return changed;
};
