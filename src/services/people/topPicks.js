// "Delhi's top picks" for the stats panel (Phase 37). Pure: no database, unit-tested directly.
//
// Each list of a shade (artists, albums, songs…) gets its most-listed items: how many people list
// each one, counting a person once per item. Only items 2+ people list are shown, so a count never
// points at one person (the same idea as the admin charts' 3+ floor, spec §11.3). "This week" counts
// only entries added in the last 7 days.

export const TOP_PER_LIST = 5;
export const TOP_MIN_PEOPLE = 2;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * docs: [{ userId, lists: { listId: [{ itemId, rank, addedAt }] } }] (one shade, one per person)
 * listIds: the shade's lists in order. since: a Date, or null for all time.
 * → { listId: [{ itemId, count }] } best first; ties by item id so the order is stable.
 */
export const topPicks = (docs, listIds, { since = null, per = TOP_PER_LIST } = {}) => {
  const out = {};
  for (const listId of listIds) {
    const counts = new Map();
    for (const doc of docs) {
      const seen = new Set();
      for (const entry of doc.lists?.[listId] || []) {
        const id = String(entry.itemId);
        if (seen.has(id)) continue;
        if (since && !(entry.addedAt && new Date(entry.addedAt) >= since)) continue;
        seen.add(id);
        counts.set(id, (counts.get(id) || 0) + 1);
      }
    }
    out[listId] = [...counts.entries()]
      .filter(([, count]) => count >= TOP_MIN_PEOPLE)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, per)
      .map(([itemId, count]) => ({ itemId, count }));
  }
  return out;
};
