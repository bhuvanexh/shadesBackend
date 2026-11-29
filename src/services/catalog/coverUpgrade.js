// Give MusicBrainz albums and songs Apple's cover when Apple has the same one (Phase 12d).
// Same item = same cleaned title and main artist (sameItemElsewhere). Three entry points:
//   - plan / apply: a one-off pass over what is already stored (scripts/catalog-covers.js),
//   - upgradeTwinCovers: during imports and admin adds, when an Apple hit meets its MusicBrainz twin.
// Only the cover changes; the item keeps its provider, key, picks and boost.
import CatalogItem from '../../models/CatalogItem.js';
import { catalog as catalogConfig } from '../../config/env.js';
import { cleanTitle, normalizeText } from './normalize.js';
import { isAppleCover, needsBetterCover } from './covers.js';
import { sameItemElsewhere } from './index.js';
import * as itunesReal from './itunes.js';
import * as itunesMock from './itunesMock.js';

const apple = () => (catalogConfig.mock ? itunesMock : itunesReal);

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
 * Ask Apple for the same album or song by name (one paced call). Used when the catalogue holds no
 * Apple copy, which is the usual case: the importer skips what someone already picked from
 * MusicBrainz. Needs the same cleaned title and main artist, so a cover is never borrowed from a
 * look-alike. → Apple's cover URL, or null.
 */
export const appleCoverFromSearch = async (item) => {
  const artist = normalizeText(item.creatorNames?.[0] || '');
  const clean = cleanTitle(item.kind, item.title);
  if (!artist || !clean) return null;
  const hits = await apple().searchApple(item.kind, `${item.title} ${item.creatorNames[0]}`, 8);
  const match = hits.find(
    (h) =>
      cleanTitle(h.kind, h.title) === clean &&
      normalizeText(h.creatorNames?.[0] || '') === artist &&
      isAppleCover(h.thumbUrl),
  );
  return match?.thumbUrl || null;
};

/**
 * What the one-off pass would change. → { total, slow, plan: [{ id, kind, title, artist, from, to }] }
 * `total` = MusicBrainz albums and songs with a missing or slow cover; `plan` = those Apple can fix.
 * With `search`, an item with no Apple copy stored is looked up on Apple by name (a paced call each);
 * `onProgress(done, total)` reports how far it has got; failed lookups are counted, not fatal.
 */
export const planCoverUpgrades = async ({ limit = Infinity, search = false, onProgress } = {}) => {
  const plan = [];
  let failed = 0;
  let done = 0;
  const total = await CatalogItem.countDocuments(candidateFilter());
  const cursor = CatalogItem.find(candidateFilter())
    .select('kind title creatorNames provider thumbUrl')
    .lean()
    .cursor();
  for await (const item of cursor) {
    let to = await appleCoverFor(item);
    if (!to && search) {
      try {
        to = await appleCoverFromSearch(item);
      } catch {
        failed += 1;
      }
    }
    done += 1;
    onProgress?.(done, total);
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
  return { total, plan, failed };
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
