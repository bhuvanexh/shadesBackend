// Merging one catalogue item into another (spec §5.5): a typed item into the verified item it
// means, or (admin only) one typed item into another typed the same thing differently.
//
// Every person's list that held the old item now holds the new one at the same rank. If they
// already listed the new one, the old entry is dropped and the list re-ranked. Their shade version
// goes up, so matching and card caches refresh, and both items are recounted, so rarity and
// matching never double count. The old item stays, pointing at the new one (mergedInto), so the
// same typed text keeps resolving to the new item and an undo can put everything back.
import mongoose from 'mongoose';
import CatalogItem from '../../models/CatalogItem.js';
import UserShade from '../../models/UserShade.js';
import AdminAction from '../../models/AdminAction.js';
import ApiError from '../../utils/ApiError.js';
import { invalidatePeople } from '../../modules/people/people.service.js';
import { dispatchJob } from '../jobs/dispatch.js';
import { catalogEnrichQueue } from '../../queues/index.js';
import { enrichItems, recountItems } from './index.js';
import { derivedFields } from './derived.js';

const asMap = (lists) => (lists instanceof Map ? Object.fromEntries(lists) : { ...(lists || {}) });
const same = (a, b) => String(a) === String(b);
const reRank = (entries) =>
  [...entries]
    .sort((a, b) => a.rank - b.rank)
    .map((e, i) => ({ itemId: e.itemId, rank: i + 1, addedAt: e.addedAt ?? null }));
const flatIds = (lists) => {
  const ids = new Map();
  for (const entries of Object.values(lists)) {
    for (const e of entries) ids.set(String(e.itemId), e.itemId);
  }
  return [...ids.values()];
};

const aliasOf = (item) => (item.provider === 'text' ? item.providerId : item.cleanTitle);

const refreshKeys = async (itemId) => {
  const item = await CatalogItem.findById(itemId).lean();
  if (!item) return;
  const { searchKeys } = derivedFields(item);
  await CatalogItem.updateOne({ _id: itemId }, { $set: { searchKeys } });
};

const writeShade = (shade, lists) =>
  UserShade.updateOne(
    { _id: shade._id },
    { $set: { lists, itemIds: flatIds(lists) }, $inc: { version: 1 } },
  );

/**
 * Merge `fromId` into `toId`. Returns { moves, people } (moves are kept on the review for undo).
 * via 'job' writes its own audit row; admin requests are audited by requireAdmin.
 */
export const mergeItems = async (fromId, toId, { via = 'job', actorId = null } = {}) => {
  if (same(fromId, toId)) throw new ApiError(400, 'Can’t merge an item into itself');
  const [from, to] = await Promise.all([
    CatalogItem.findById(fromId).lean(),
    CatalogItem.findById(toId).lean(),
  ]);
  if (!from || !to) throw new ApiError(404, 'Item not found');
  if (from.kind !== to.kind) throw new ApiError(400, 'Items are different kinds');
  if (from.verified) throw new ApiError(400, 'Only typed items can be merged');
  if (to.mergedInto) throw new ApiError(400, 'That item was itself merged away');

  const moves = [];
  const shades = await UserShade.find({ itemIds: from._id }).lean();
  for (const shade of shades) {
    const lists = asMap(shade.lists);
    for (const [list, entries] of Object.entries(lists)) {
      const old = entries.find((e) => same(e.itemId, from._id));
      if (!old) continue;
      const hadTarget = entries.some((e) => same(e.itemId, to._id));
      moves.push({
        userShadeId: shade._id,
        list,
        rank: old.rank,
        addedAt: old.addedAt ?? null,
        hadTarget,
      });
      lists[list] = reRank(
        entries
          .filter((e) => !(hadTarget && same(e.itemId, from._id)))
          .map((e) => (same(e.itemId, from._id) ? { ...e, itemId: to._id } : e)),
      );
    }
    await writeShade(shade, lists);
  }

  // Earlier merges into the old item follow it, so nothing points at a merged-away item.
  await CatalogItem.updateMany({ mergedInto: from._id }, { $set: { mergedInto: to._id } });
  await CatalogItem.updateOne({ _id: from._id }, { $set: { mergedInto: to._id } });
  const aliases = [aliasOf(from), ...(from.aliases || [])].filter(Boolean);
  await CatalogItem.updateOne({ _id: to._id }, { $addToSet: { aliases: { $each: aliases } } });
  await refreshKeys(to._id);
  await recountItems([from._id, to._id]);
  await invalidatePeople();

  if (to.verified && !to.enrichedAt && to.provider !== 'text') {
    const ids = [String(to._id)];
    await dispatchJob(catalogEnrichQueue, 'enrich', { itemIds: ids }, () => enrichItems(ids));
  }
  if (via === 'job') {
    await AdminAction.create({
      actorId,
      via: 'job',
      action: 'job catalog-reconcile merge',
      targetId: String(to._id),
      summary: { from: String(from._id), kind: from.kind, text: from.title, people: shades.length },
    });
  }
  return { moves, people: shades.length };
};

/** Put a merge back: every moved entry returns to the typed item at its old rank. */
export const undoMerge = async ({ fromId, toId, moves }) => {
  const from = await CatalogItem.findById(fromId).lean();
  const to = await CatalogItem.findById(toId).lean();
  if (!from || !to) throw new ApiError(404, 'Item not found');

  for (const move of moves) {
    const shade = await UserShade.findById(move.userShadeId).lean();
    if (!shade) continue; // shade or account deleted since
    const lists = asMap(shade.lists);
    const entries = lists[move.list] || [];
    if (entries.some((e) => same(e.itemId, from._id))) continue; // already back
    let next;
    if (move.hadTarget) {
      // Re-insert the typed entry just before whatever now holds its old rank.
      next = reRank([
        ...entries.map((e) => ({ ...e, rank: e.rank >= move.rank ? e.rank + 1 : e.rank })),
        { itemId: from._id, rank: move.rank, addedAt: move.addedAt },
      ]);
    } else {
      if (!entries.some((e) => same(e.itemId, to._id))) continue; // they removed it since
      next = reRank(entries.map((e) => (same(e.itemId, to._id) ? { ...e, itemId: from._id } : e)));
    }
    lists[move.list] = next;
    await writeShade(shade, lists);
  }

  await CatalogItem.updateOne({ _id: from._id }, { $set: { mergedInto: null } });
  await CatalogItem.updateOne({ _id: to._id }, { $pull: { aliases: aliasOf(from) } });
  await refreshKeys(to._id);
  await recountItems([from._id, to._id]);
  await invalidatePeople();
};

export const isObjectId = (id) => mongoose.isValidObjectId(id);
