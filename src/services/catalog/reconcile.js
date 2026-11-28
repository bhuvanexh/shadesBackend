// Nightly reconcile (spec §5.5): typed music items, most picked first, are matched against the
// local index and then, slowly, MusicBrainz.
//
// Auto-merge only when it's unambiguous:
//   - typed with an artist ("Kasoor - Prateek Kuhad"): exactly one item with that cleaned title
//     by that artist;
//   - otherwise exactly one item with that cleaned title, or one with at least 10× the listeners
//     of the next (owner, Phase 12), and that item has at least 500 listeners or Shades picks.
//     Songs and albums typed without an artist must also have been checked against MusicBrainz,
//     so a lone local match can't hide other songs of that name.
// Anything else close goes to the admin "possible matches" list. Typed items that look like typos
// of each other go to the list too and are never merged automatically.
import CatalogItem from '../../models/CatalogItem.js';
import CatalogMatchReview from '../../models/CatalogMatchReview.js';
import { catalog as catalogConfig } from '../../config/env.js';
import * as musicbrainz from './musicbrainz.js';
import * as mockProvider from './mockProvider.js';
import * as lbLive from './listenbrainz.js';
import * as lbMock from './listenbrainzMock.js';
import { createFromHit } from './index.js';
import { cleanText, cleanTitle, editDistance, isNearDuplicate, splitTyped } from './normalize.js';
import { mergeItems } from './merge.js';
import { withJobLock } from './jobLock.js';

const mb = () => (catalogConfig.mock ? mockProvider : musicbrainz);
const lb = () => (catalogConfig.mock ? lbMock : lbLive);

export const MUSIC = ['artist', 'album', 'song'];
export const DOMINANCE = 10;
// A title-only auto-merge needs a winner this many ListenBrainz listeners strong (or picked).
export const MIN_LISTENERS = 500;
const DAY = 24 * 3600 * 1000;
// Re-check typed items as the index grows: after 1, 3, 7, then every 30 days.
const RECHECK_AFTER = [DAY, 3 * DAY, 7 * DAY];
const MAX_TYPED_PER_RUN = 2000;
const NEAR_DUP_LIMIT = 5000;
// An admin dismissed every candidate: never re-checked automatically.
export const DISMISSED_ATTEMPTS = 99;

export const dueForCheck = (item, now = Date.now()) => {
  const { checkedAt, attempts = 0 } = item.reconcile || {};
  if (attempts >= DISMISSED_ATTEMPTS) return false;
  if (!checkedAt) return true;
  const wait = RECHECK_AFTER[attempts - 1] ?? 30 * DAY;
  return now - new Date(checkedAt).getTime() >= wait;
};

/** A candidate as decide() sees it. */
const candidateFrom = (source) => ({
  itemId: source._id || null,
  hit: source._id ? null : source,
  title: source.title,
  subtitle: source.subtitle || '',
  cleanTitle: cleanTitle(source.kind, source.title),
  artists: (source.creatorNames || []).map(cleanText),
  popularity: source.popularity || 0,
  userCount: source.userCount || 0,
});

/**
 * Pure decision for one typed item. Returns
 *   { action: 'merge', target, reason } | { action: 'review', candidates } | { action: 'none' }
 * where review candidates carry a reason: exact, title (same title, other artist), close.
 */
export const decide = (kind, typedTitle, candidates, { liveChecked = false } = {}) => {
  const split = splitTyped(kind, typedTitle);
  const whole = cleanTitle(kind, typedTitle);

  const pickOne = (list) => {
    if (list.length === 1) return list[0];
    const sorted = [...list].sort((a, b) => b.popularity - a.popularity);
    if (
      sorted.length > 1 &&
      sorted[0].popularity >= DOMINANCE * Math.max(1, sorted[1].popularity)
    ) {
      return sorted[0];
    }
    return null;
  };

  if (split) {
    const exact = candidates.filter(
      (c) => c.cleanTitle === split.title && c.artists.includes(split.artist),
    );
    if (exact.length === 1) return { action: 'merge', target: exact[0], reason: 'exact' };
    if (exact.length > 1) {
      return { action: 'review', candidates: exact.map((c) => ({ ...c, reason: 'exact' })) };
    }
  }

  const sameTitle = candidates.filter((c) => c.cleanTitle === whole);
  // A dash or "by" that wasn't an artist after all ("Stand by Me").
  // Read as a title alone, a song or album has no artist to pin it down, so MusicBrainz must have
  // been asked too; artists need only the local check. And because a MusicBrainz search is only a
  // sample, the winner must be known to people: enough ListenBrainz listeners, or picked on Shades
  // (Phase 12 live check: "Yesterday" otherwise went to a 1974 cover with no listeners).
  if (sameTitle.length) {
    const target = pickOne(sameTitle);
    const known = target && (target.popularity >= MIN_LISTENERS || target.userCount > 0);
    if (known && (kind === 'artist' || liveChecked)) {
      return { action: 'merge', target, reason: 'exact' };
    }
  }

  const reviewable = [];
  const seen = new Set();
  const add = (c, reason) => {
    const key = c.itemId ? String(c.itemId) : `${c.hit?.provider}:${c.hit?.providerId}`;
    if (seen.has(key)) return;
    seen.add(key);
    reviewable.push({ ...c, reason });
  };
  for (const c of sameTitle) add(c, 'exact');
  if (split)
    for (const c of candidates.filter((x) => x.cleanTitle === split.title)) add(c, 'title');
  const target = split ? split.title : whole;
  for (const c of candidates) {
    if (c.cleanTitle && editDistance(c.cleanTitle, target, 2) <= 2) add(c, 'close');
  }
  if (!reviewable.length) return { action: 'none' };
  return {
    action: 'review',
    candidates: reviewable.sort((a, b) => b.popularity - a.popularity).slice(0, 8),
  };
};

/** Local candidates: same cleaned title (either reading of the text) or a known alias. */
export const localCandidates = async (typed) => {
  const split = splitTyped(typed.kind, typed.title);
  const titles = [...new Set([cleanTitle(typed.kind, typed.title), split?.title].filter(Boolean))];
  const items = await CatalogItem.find({
    kind: typed.kind,
    verified: true,
    $or: [{ cleanTitle: { $in: titles } }, { aliases: typed.providerId }],
  })
    .sort({ rankScore: -1 })
    .limit(30)
    .lean();
  return items.map(candidateFrom);
};

/** Live MusicBrainz candidates not already local, with ListenBrainz listeners. One or two calls. */
export const liveCandidates = async (typed, local) => {
  // "Karma Police by Radiohead": search title and artist as separate fields (a plain search fills
  // up with covers whose titles contain "Radiohead"), and fall back to a plain search without the
  // separator words if that finds nothing.
  const split = splitTyped(typed.kind, typed.title);
  let hits = split ? await mb().searchTitleArtist(typed.kind, split.title, split.artist) : [];
  if (!hits.length) {
    hits = await mb().search(typed.kind, split ? `${split.title} ${split.artist}` : typed.title);
  }
  const known = new Set(local.map((c) => c.itemId && String(c.itemId)));
  const localKeys = new Set(
    (
      await CatalogItem.find({ _id: { $in: [...known].filter(Boolean) } })
        .select('key matchKey')
        .lean()
    ).flatMap((i) => [i.key, i.matchKey].filter(Boolean)),
  );
  const fresh = hits.filter(
    (h) =>
      h.kind === typed.kind &&
      !localKeys.has(`${h.provider}:${h.kind}:${h.providerId}`) &&
      !(h.matchKey && localKeys.has(h.matchKey)),
  );
  if (fresh.length) {
    try {
      const counts = await lb().popularity(
        typed.kind,
        fresh.map((h) => h.providerId),
      );
      for (const h of fresh) h.popularity = counts.get(h.providerId) || 0;
    } catch {
      /* listeners are a tie-breaker only */
    }
  }
  return fresh.map(candidateFrom);
};

const upsertReview = (typed, type, candidates) =>
  CatalogMatchReview.findOneAndUpdate(
    { itemId: typed._id, type, status: 'pending' },
    {
      $set: {
        kind: typed.kind,
        candidates: candidates.map(({ itemId, hit, title, subtitle, popularity, reason }) => ({
          itemId,
          hit,
          title,
          subtitle,
          popularity,
          reason,
        })),
      },
    },
    { upsert: true, new: true },
  );

/** Merge a typed item into a candidate (creating it from a live hit if needed); records the review. */
export const mergeIntoCandidate = async (typed, candidate, { status, via, actorId, review }) => {
  let targetId = candidate.itemId;
  if (!targetId && candidate.hit) {
    const created = await createFromHit(candidate.hit, { source: 'pick' });
    if (candidate.hit.popularity) {
      await CatalogItem.updateOne(
        { _id: created._id, popularity: { $lt: candidate.hit.popularity } },
        { $set: { popularity: candidate.hit.popularity, popularityAt: new Date() } },
      );
    }
    targetId = created._id;
  }
  const { moves } = await mergeItems(typed._id, targetId, { via, actorId });
  const set = {
    status,
    mergedTo: targetId,
    moves,
    decidedBy: actorId || null,
    decidedAt: new Date(),
  };
  if (review) {
    await CatalogMatchReview.updateOne({ _id: review._id }, { $set: set });
    return review._id;
  }
  const row = await CatalogMatchReview.create({
    type: 'match',
    kind: typed.kind,
    itemId: typed._id,
    candidates: [
      {
        itemId: targetId,
        title: candidate.title,
        subtitle: candidate.subtitle,
        popularity: candidate.popularity,
        reason: 'exact',
      },
    ],
    ...set,
  });
  return row._id;
};

/** Typed items that look like one thing typed twice, per kind. Writes 'duplicate' reviews. */
export const findNearDuplicates = async () => {
  const typed = await CatalogItem.find({
    provider: 'text',
    mergedInto: null,
    userCount: { $gt: 0 },
  })
    .sort({ userCount: -1 })
    .limit(NEAR_DUP_LIMIT)
    .select('kind title providerId cleanTitle userCount')
    .lean();
  const dismissed = new Set(
    (
      await CatalogMatchReview.find({ type: 'duplicate', status: 'dismissed' })
        .select('itemId candidates.itemId')
        .lean()
    ).flatMap((r) => r.candidates.map((c) => `${r.itemId}|${c.itemId}`)),
  );
  let found = 0;
  const byKind = new Map();
  for (const t of typed) {
    const text = t.providerId.replace('|', ' ');
    if (!byKind.has(t.kind)) byKind.set(t.kind, []);
    byKind.get(t.kind).push({ ...t, text, len: Array.from(text).length });
  }
  for (const list of byKind.values()) {
    list.sort((a, b) => a.len - b.len);
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length && list[j].len - list[i].len <= 2; j += 1) {
        const [a, b] = [list[i], list[j]];
        if (!isNearDuplicate(a.text, b.text)) continue;
        // The less-picked one is the one to fold into the other.
        const [minor, major] = a.userCount <= b.userCount ? [a, b] : [b, a];
        if (dismissed.has(`${minor._id}|${major._id}`)) continue;
        await CatalogMatchReview.findOneAndUpdate(
          { itemId: minor._id, type: 'duplicate', status: 'pending' },
          {
            $set: { kind: minor.kind },
            $addToSet: {
              candidates: {
                itemId: major._id,
                title: major.title,
                subtitle: `${major.userCount} ${major.userCount === 1 ? 'person' : 'people'}`,
                popularity: 0,
                reason: 'typo',
              },
            },
          },
          { upsert: true },
        );
        found += 1;
      }
    }
  }
  return found;
};

/**
 * One nightly run. Options: mbBudget (MusicBrainz searches), deadlineMs.
 * Returns { checked, merged, reviews, duplicates, liveSearches }.
 */
export const runReconcile = async ({
  mbBudget = catalogConfig.reconcileMbPerRun,
  deadlineMs = 60 * 60 * 1000,
  log = () => {},
} = {}) =>
  withJobLock('catalog-reconcile', deadlineMs + 10 * 60 * 1000, async () => {
    const started = Date.now();
    const summary = { checked: 0, merged: 0, reviews: 0, duplicates: 0, liveSearches: 0 };
    const pending = new Set(
      (
        await CatalogMatchReview.find({ type: 'match', status: 'pending' }).select('itemId').lean()
      ).map((r) => String(r.itemId)),
    );
    const typed = (
      await CatalogItem.find({
        provider: 'text',
        kind: { $in: MUSIC },
        mergedInto: null,
        userCount: { $gt: 0 },
      })
        .sort({ userCount: -1 })
        .limit(MAX_TYPED_PER_RUN)
        .lean()
    ).filter((t) => dueForCheck(t) && !pending.has(String(t._id)));

    for (const item of typed) {
      if (Date.now() - started > deadlineMs) break;
      const local = await localCandidates(item);
      let candidates = local;
      let decision = decide(item.kind, item.title, candidates);
      let liveChecked = false;
      if (decision.action !== 'merge' && summary.liveSearches < mbBudget) {
        try {
          summary.liveSearches += 1;
          candidates = [...local, ...(await liveCandidates(item, local))];
          liveChecked = true;
          decision = decide(item.kind, item.title, candidates, { liveChecked });
        } catch (err) {
          log(`live search failed for "${item.title}": ${err.message}`);
        }
      }
      // Without MusicBrainz this run, don't count it as a check: try again next night.
      const counted = liveChecked || decision.action === 'merge';
      if (decision.action === 'merge') {
        await mergeIntoCandidate(item, decision.target, { status: 'auto-merged', via: 'job' });
        summary.merged += 1;
        log(`merged "${item.title}" → "${decision.target.title}"`);
      } else if (decision.action === 'review' && (liveChecked || item.kind === 'artist')) {
        // (A song or album not yet checked on MusicBrainz waits for a night with budget.)
        await upsertReview(item, 'match', decision.candidates);
        summary.reviews += 1;
      }
      if (counted) {
        await CatalogItem.updateOne(
          { _id: item._id },
          { $set: { 'reconcile.checkedAt': new Date() }, $inc: { 'reconcile.attempts': 1 } },
        );
      }
      summary.checked += 1;
    }
    summary.duplicates = await findNearDuplicates();
    return summary;
  });
