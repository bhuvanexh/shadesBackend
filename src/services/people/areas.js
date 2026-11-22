// Tier-1 taste labels (spec §7.2): people grouped by their res-6 area, each group labelled with
// items that are DISTINCTIVE to it (share of people here who list it ÷ share across NCR), not the
// most popular items overall. Pure: no database, so it is unit-tested directly.

export const AREA_ITEMS_MAX = 8;
export const SMALL_GROUP = 5; // under this, rotate through all their items
export const SMALL_GROUP_ITEMS_MAX = 24;
export const MIN_SUPPORT = 2; // in groups of SMALL_GROUP or more, an item needs 2+ people here

const mostCommon = (values) => {
  const counts = new Map();
  let best = null;
  let bestCount = 0;
  for (const v of values) {
    if (!v) continue;
    const n = (counts.get(v) || 0) + 1;
    counts.set(v, n);
    // Ties keep the first seen, so the answer is stable for a given input order.
    if (n > bestCount) {
      best = v;
      bestCount = n;
    }
  }
  return best;
};

/** How many people list each item, counting a person once per item. */
export const itemCounts = (people) => {
  const counts = new Map();
  for (const person of people) {
    for (const id of new Set(person.items)) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
};

/**
 * Rank a group's items. Returns item ids.
 *   - groups under SMALL_GROUP: all their items, most shared first (capped)
 *   - otherwise: items with MIN_SUPPORT+ people here, by distinctiveness, then by count here;
 *     if fewer than AREA_ITEMS_MAX qualify, the rest are filled by count here
 */
export const rankGroupItems = (members, ncrCounts, ncrTotal) => {
  const here = itemCounts(members);
  const n = members.length;
  const byCount = (a, b) => here.get(b) - here.get(a) || String(a).localeCompare(String(b));
  const ids = [...here.keys()];
  if (n < SMALL_GROUP) return ids.sort(byCount).slice(0, SMALL_GROUP_ITEMS_MAX);

  const score = (id) => here.get(id) / n / (ncrCounts.get(id) / ncrTotal);
  const supported = ids
    .filter((id) => here.get(id) >= MIN_SUPPORT)
    .sort((a, b) => score(b) - score(a) || byCount(a, b));
  const ranked = supported.slice(0, AREA_ITEMS_MAX);
  if (ranked.length < AREA_ITEMS_MAX) {
    const taken = new Set(ranked);
    ranked.push(
      ...ids
        .filter((id) => !taken.has(id))
        .sort(byCount)
        .slice(0, AREA_ITEMS_MAX - ranked.length),
    );
  }
  return ranked;
};

/**
 * people: [{ id, pos: [lng, lat], area, locality, items: [itemId] }] for one shade (or all).
 * Returns groups sorted by size: { id, center: [lng, lat], count, locality, items: [itemId] }.
 */
export const groupAreas = (people) => {
  const ncrCounts = itemCounts(people);
  const groups = new Map();
  for (const person of people) {
    if (!groups.has(person.area)) groups.set(person.area, []);
    groups.get(person.area).push(person);
  }
  const round5 = (v) => Math.round(v * 1e5) / 1e5;
  return [...groups.entries()]
    .map(([id, members]) => ({
      id,
      center: [
        round5(members.reduce((s, m) => s + m.pos[0], 0) / members.length),
        round5(members.reduce((s, m) => s + m.pos[1], 0) / members.length),
      ],
      count: members.length,
      locality: mostCommon(members.map((m) => m.locality)) || 'Delhi NCR',
      items: rankGroupItems(members, ncrCounts, people.length),
    }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
};
