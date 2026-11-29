// The status line at the foot of a share card (spec §6.3, §11.1). Pure.
//
//   1. rarity of 70% or more        → "Rarer than 84% of Delhi"
//   2. otherwise, their rarest pick → "Only 4 people in Delhi have “Masaan” in their list"
//   3. otherwise                    → "Founding dot #23" / "One of the first 600 dots in Delhi"
//
// "Only N" uses the same bound as the match clause (score.js `onlyFewMax`). An item only the
// person themself lists (N = 1) never gets a line: it reads oddly, so the card falls through.

export const RARITY_SHOW_FROM = 70;
export const ONLY_MAX = 10;
const TITLE_MAX = 24;

const short = (title) =>
  title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1).trimEnd()}…` : title;

/**
 * items: [{ title, userCount }] in the person's ranked order.
 * → { title, people } for the rarest item listed by 2 to ONLY_MAX people, or null.
 * On a tie the higher-ranked item wins.
 */
export const rarestPick = (items = []) => {
  let best = null;
  for (const item of items) {
    const people = Number(item?.userCount);
    if (!item?.title || !(people >= 2 && people <= ONLY_MAX)) continue;
    if (!best || people < best.people) best = { title: item.title, people };
  }
  return best;
};

export const rarityLine = ({ rarity, rarest, foundingNumber, population }) => {
  if (rarity !== null && rarity !== undefined && rarity >= RARITY_SHOW_FROM) {
    return `Rarer than ${rarity}% of Delhi`;
  }
  if (rarest)
    return `Only ${rarest.people} people in Delhi have “${short(rarest.title)}” in their list`;
  if (foundingNumber) return `Founding dot #${foundingNumber}`;
  return `One of the first ${Math.max(population || 0, 1)} dots in Delhi`;
};
