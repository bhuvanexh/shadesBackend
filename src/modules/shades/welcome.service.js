// The welcome box after someone fills their first shade (Phase 36):
//   - common:  the pick they share with the most other people on the globe ("12 others in Delhi
//              have Drake in their top 5"), or null when nobody shares any
//   - taste:   their archetype and the share card's status line for this shade
//   - matches: their three best matches, each with the strongest reason
//   - hasDot:  whether they have a location (no location → the box asks for one)
//
// "Others" are the people the People globe counts (visibleUserFilter: a location, a filled shade,
// active, no hidden guests, no demo users in production), minus the viewer and anyone blocked
// either way. Only counts and public preview fields leave this module.
import UserShade from '../../models/UserShade.js';
import ApiError from '../../utils/ApiError.js';
import { SHADES } from '../../constants/shades.js';
import { blockedIdsFor, getStats, loadBase } from '../people/people.service.js';
import { bestMatches } from '../match/match.service.js';
import { archetypeFor } from '../../services/archetypes/index.js';
import { rarityFor } from '../../services/rarity/index.js';
import { rarestPick, rarityLine } from '../../services/cards/rarityLine.js';
import { populateShades } from './shade.service.js';

// People scored for "your best matches": everyone who shares a pick first, then others with the
// same shade, up to the match service's own cap.
export const WELCOME_CANDIDATES = 200;
export const WELCOME_MATCHES = 3;

/** A shade's items in the person's order: rank 1 of every list, then rank 2, … (list order on ties). */
export const orderedItems = (shade, definition) => {
  const lists = definition.lists.map(({ id }) => shade.lists[id] || []);
  const out = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i += 1) {
    lists.forEach((list, listIndex) => {
      if (list[i]) out.push({ ...list[i].item, listId: definition.lists[listIndex].id });
    });
  }
  return out;
};

/**
 * Pure: the item shared with the most others. items in the person's order; counts: id → others.
 * Ties go to the earlier (higher-ranked) item. → { item, others } or null.
 */
export const pickCommon = (items, counts) => {
  let best = null;
  for (const item of items) {
    const others = counts.get(String(item.id)) || 0;
    if (others > 0 && (!best || others > best.others)) best = { item, others };
  }
  return best;
};

const publicPerson = (p) => ({
  id: p.id,
  username: p.username,
  avatarId: p.avatarId,
  pronouns: p.pronouns || '',
  locality: p.locality,
});

export const welcomeFor = async (user, shadeId) => {
  const definition = SHADES[shadeId];
  if (!definition) throw new ApiError(404, 'Unknown shade', [], 'UNKNOWN_SHADE');
  const [shade] = await populateShades(
    await UserShade.find({ userId: user._id, shade: shadeId }).lean(),
  );
  if (!shade?.itemCount) throw new ApiError(404, 'Fill this shade first', [], 'NO_SHADE');

  const selfId = String(user._id);
  const [base, blocked] = await Promise.all([loadBase(), blockedIdsFor(user._id)]);
  const others = base.people.filter((p) => p.id !== selfId && !blocked.has(p.id));

  const items = orderedItems(shade, definition);
  const mine = new Set(items.map((i) => String(i.id)));
  const counts = new Map();
  const sharing = [];
  const sameShade = [];
  for (const person of others) {
    const theirs = new Set(Object.values(person.shades).flatMap((s) => s.items || []));
    let shares = false;
    for (const id of theirs) {
      if (!mine.has(id)) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
      shares = true;
    }
    if (shares) sharing.push(person);
    else if (person.shades[shadeId]) sameShade.push(person);
  }
  const common = pickCommon(items, counts);

  const byId = new Map(others.map((p) => [p.id, p]));
  const candidates = [...sharing, ...sameShade].slice(0, WELCOME_CANDIDATES).map((p) => p.id);
  const matches = (await bestMatches(user, candidates, WELCOME_MATCHES)).map((m) => ({
    ...publicPerson(byId.get(m.id)),
    percent: m.percent,
    reason: m.reason,
  }));

  const [archetype, rarity, stats] = await Promise.all([
    archetypeFor(user._id, shadeId),
    rarityFor(user._id, shadeId),
    getStats(),
  ]);
  const line = rarityLine({
    rarity: rarity.percent,
    rarest: rarestPick(items),
    foundingNumber: user.foundingNumber || null,
    population: stats.dotsLit,
  });

  return {
    shade: shadeId,
    common: common
      ? {
          others: common.others,
          item: {
            id: String(common.item.id),
            kind: common.item.kind,
            title: common.item.title,
            subtitle: common.item.subtitle || '',
            thumbUrl: common.item.thumbUrl || null,
          },
        }
      : null,
    taste: {
      archetype: archetype?.archetype
        ? { name: archetype.archetype.name, line: archetype.archetype.line }
        : null,
      line,
    },
    matches,
    hasDot: typeof user.location?.h3Cell === 'string',
  };
};
