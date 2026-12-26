// Shades v3 (spec §5): ranked lists of catalogue items per shade.
import UserShade from '../../models/UserShade.js';
import CatalogItem from '../../models/CatalogItem.js';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import {
  COMING_SOON_SHADES,
  LIST_MAX,
  SHADE_IDS,
  SHADE_MIN_ITEMS,
  SHADES,
} from '../../constants/shades.js';
import { gemini, shadeEmbeddings } from '../../config/env.js';
import { isRedisMock } from '../../config/redis.js';
import {
  enrichItems,
  recountItems,
  rememberApplePicks,
  resolveEntry,
  toPublicItem,
} from '../../services/catalog/index.js';
import { dispatchJob } from '../../services/jobs/dispatch.js';
import { assignFoundingNumber } from '../../services/people/founding.js';
import { invalidatePeople } from '../people/people.service.js';
import { AI_SHADES, refreshArchetype } from '../../services/archetypes/index.js';
import { catalogEnrichQueue, embeddingGenerateQueue } from '../../queues/index.js';

export const listDefinitions = () => ({
  minItems: SHADE_MIN_ITEMS,
  shades: SHADE_IDS.map((id) => ({
    id,
    name: SHADES[id].name,
    lists: SHADES[id].lists.map((list) => ({ ...list, max: LIST_MAX })),
  })),
  comingSoon: COMING_SOON_SHADES,
});

const listsAsObject = (lists) => (lists instanceof Map ? Object.fromEntries(lists) : lists || {});

/** Shade documents → { shade, version, updatedAt, itemCount, lists: { list: [{ rank, item }] } }. */
export const populateShades = async (docs) => {
  const ids = docs.flatMap((doc) => doc.itemIds || []);
  const items = await CatalogItem.find({ _id: { $in: ids } }).lean();
  const byId = new Map(items.map((item) => [String(item._id), toPublicItem(item)]));
  return docs
    .map((doc) => {
      const lists = listsAsObject(doc.lists);
      return {
        shade: doc.shade,
        version: doc.version,
        updatedAt: doc.updatedAt,
        itemCount: (doc.itemIds || []).length,
        lists: Object.fromEntries(
          (SHADES[doc.shade]?.lists || []).map(({ id }) => [
            id,
            [...(lists[id] || [])]
              .sort((a, b) => a.rank - b.rank)
              .map(({ itemId, rank }) => ({ rank, item: byId.get(String(itemId)) }))
              .filter((entry) => entry.item),
          ]),
        ),
      };
    })
    .sort((a, b) => SHADE_IDS.indexOf(a.shade) - SHADE_IDS.indexOf(b.shade));
};

export const getShadesFor = async (userId) =>
  populateShades(await UserShade.find({ userId }).lean());

const assertShade = (shadeId) => {
  if (!SHADES[shadeId]) {
    const soon = COMING_SOON_SHADES.some((s) => s.id === shadeId);
    throw new ApiError(
      400,
      soon ? 'That shade is coming soon' : 'Unknown shade',
      [],
      soon ? 'SHADE_COMING_SOON' : 'UNKNOWN_SHADE',
    );
  }
};

/**
 * Replace one shade's lists. body.lists: { <listId>: [entry, …] } in rank order, where an entry is
 * { provider, providerId } (a catalogue pick) or { text } ("Can't find it? Add as text").
 */
export const saveShade = async (userId, shadeId, { lists = {} } = {}) => {
  assertShade(shadeId);
  const definition = SHADES[shadeId];
  const known = new Set(definition.lists.map((l) => l.id));
  const unknown = Object.keys(lists).filter((id) => !known.has(id));
  if (unknown.length) {
    throw new ApiError(400, `Unknown list: ${unknown.join(', ')}`, [], 'UNKNOWN_LIST');
  }
  const total = definition.lists.reduce((n, l) => n + (lists[l.id]?.length || 0), 0);
  if (total < SHADE_MIN_ITEMS) {
    throw new ApiError(400, 'Add at least one item to save this shade', [], 'SHADE_EMPTY');
  }

  // Keep when each item joined the shade across re-saves (trending counts new picks only).
  const previous = await UserShade.findOne({ userId, shade: shadeId })
    .select('itemIds lists')
    .lean();
  const addedAtById = new Map();
  for (const entries of Object.values(listsAsObject(previous?.lists))) {
    for (const e of entries || []) if (e.addedAt) addedAtById.set(String(e.itemId), e.addedAt);
  }
  const now = new Date();

  await rememberApplePicks(
    definition.lists.flatMap(({ id, kind }) =>
      (lists[id] || []).slice(0, LIST_MAX).map((entry) => ({ kind, entry })),
    ),
  ).catch(() => {}); // Apple is away: each entry says so itself below

  const resolvedLists = {};
  const items = [];
  for (const { id, kind, label } of definition.lists) {
    const entries = lists[id] || [];
    if (entries.length > LIST_MAX) {
      throw new ApiError(400, `${label}: up to ${LIST_MAX}`, [], 'LIST_TOO_LONG');
    }
    const seen = new Set();
    resolvedLists[id] = [];
    // Sequential: provider lookups are paced, and most picks are already cached.
    for (const [index, entry] of entries.entries()) {
      const item = await resolveEntry(kind, entry).catch((err) => {
        // Name the entry, so a client can keep the rest of the list and send this one as text.
        if (err instanceof ApiError) err.details = { ...err.details, list: id, index };
        throw err;
      });
      if (seen.has(String(item._id))) {
        throw new ApiError(400, `${item.title} is in ${label} twice`, [], 'DUPLICATE_ITEM');
      }
      seen.add(String(item._id));
      items.push(item);
      resolvedLists[id].push({
        itemId: item._id,
        rank: resolvedLists[id].length + 1,
        addedAt: addedAtById.get(String(item._id)) || now,
      });
    }
  }
  const itemIds = items.map((item) => item._id);

  const doc = await UserShade.findOneAndUpdate(
    { userId, shade: shadeId },
    { $set: { lists: resolvedLists, itemIds }, $inc: { version: 1 } },
    { upsert: true, new: true },
  ).lean();

  // userCount changes only for items added or removed; a reorder changes nothing.
  const before = new Set((previous?.itemIds || []).map(String));
  const after = new Set(itemIds.map(String));
  const changed = [...before, ...after].filter((id) => before.has(id) !== after.has(id));
  await recountItems(changed);
  await User.updateOne({ _id: userId }, { $addToSet: { unlockedShades: shadeId } });
  // A filled shade lights the dot (spec §7.3) and may earn a founding number.
  await assignFoundingNumber(userId);
  await invalidatePeople();
  // The card archetype is picked in the background (Gemini takes seconds); cards never wait for it.
  if (gemini.apiKey && AI_SHADES.has(shadeId)) refreshArchetype(userId, shadeId).catch(() => {});

  const toEnrich = items.filter((item) => !item.enrichedAt && item.provider !== 'text');
  if (toEnrich.length) {
    const ids = toEnrich.map((item) => String(item._id));
    await dispatchJob(catalogEnrichQueue, 'enrich', { itemIds: ids }, () => enrichItems(ids));
  }
  if (shadeEmbeddings && !isRedisMock) {
    await embeddingGenerateQueue.add('embed', { userShadeId: String(doc._id) });
  }

  const [populated] = await populateShades([doc]);
  return populated;
};

export const deleteShade = async (userId, shadeId) => {
  assertShade(shadeId);
  const doc = await UserShade.findOneAndDelete({ userId, shade: shadeId }).lean();
  if (!doc) throw new ApiError(404, 'Shade not found');
  await recountItems(doc.itemIds);
  await User.updateOne({ _id: userId }, { $pull: { unlockedShades: shadeId } });
  await invalidatePeople();
};

/** Number of shades with at least one item: the profile gate (spec §5.1). */
export const filledShadeCount = (userId) =>
  UserShade.countDocuments({ userId, 'itemIds.0': { $exists: true } });
