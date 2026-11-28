// 007 — the local music index (spec §5.5, Phase 12). Idempotent.
//   1. Indexes for catalogue search, reconcile, match reviews and the importer's work list.
//   2. Every existing catalogue item gets the new fields: search keys, cleaned title, rank score,
//      source 'pick', no listeners yet.
//   3. Typed items are re-keyed with the stronger cleaning (typedKey). Two typed items that now
//      clean to the same text are merged (same rules as the nightly reconcile's merge: picks
//      move, lists de-duplicated and re-ranked, counts exact, an audit row each).
//   4. List entries get addedAt (their shade's last update; trending starts counting from now).
import mongoose from 'mongoose';
import CatalogItem, { catalogKey } from '../../models/CatalogItem.js';
import CatalogMatchReview from '../../models/CatalogMatchReview.js';
import CatalogImportArtist from '../../models/CatalogImportArtist.js';
import UserShade from '../../models/UserShade.js';
import { derivedFields } from '../../services/catalog/derived.js';
import { typedKey } from '../../services/catalog/normalize.js';
import { mergeItems } from '../../services/catalog/merge.js';

const BATCH = 500;

const migration007 = async () => {
  await Promise.all([
    CatalogItem.syncIndexes(),
    CatalogMatchReview.syncIndexes(),
    CatalogImportArtist.syncIndexes(),
    UserShade.syncIndexes(),
  ]);
  const raw = mongoose.connection.db.collection('catalogitems');

  // 2. New fields on items written before Phase 12.
  let backfilled = 0;
  let ops = [];
  const flush = async () => {
    if (ops.length) await raw.bulkWrite(ops, { ordered: false });
    backfilled += ops.length;
    ops = [];
  };
  for await (const item of raw.find({ rankScore: { $exists: false } })) {
    ops.push({
      updateOne: {
        filter: { _id: item._id },
        update: {
          $set: {
            source: 'pick',
            popularity: 0,
            popularityAt: null,
            boost: 0,
            aliases: [],
            trendingCount: 0,
            mergedInto: null,
            reconcile: { checkedAt: null, attempts: 0 },
            ...derivedFields({ ...item, aliases: [], popularity: 0, boost: 0 }),
          },
        },
      },
    });
    if (ops.length >= BATCH) await flush();
  }
  await flush();

  // 3. Typed items under the stronger cleaning.
  let rekeyed = 0;
  let merged = 0;
  for await (const item of raw.find({ provider: 'text', mergedInto: null })) {
    const providerId = typedKey(item.kind, item.title).slice(0, 200);
    if (providerId === item.providerId) continue;
    const key = catalogKey('text', item.kind, providerId);
    const other = await raw.findOne({ key });
    if (other && String(other._id) !== String(item._id)) {
      // Keep the one more people list; the other folds into it.
      const [from, to] =
        (item.userCount || 0) > (other.userCount || 0) ? [other, item] : [item, other];
      await mergeItems(from._id, to._id, { via: 'job' });
      if (String(to._id) === String(item._id)) {
        await raw.updateOne({ _id: other._id }, { $set: { key: `${key}#merged-${other._id}` } });
        await raw.updateOne({ _id: item._id }, { $set: { key, providerId } });
      }
      merged += 1;
      continue;
    }
    await raw.updateOne({ _id: item._id }, { $set: { key, providerId } });
    rekeyed += 1;
  }

  // 4. addedAt on list entries.
  let entries = 0;
  const shades = mongoose.connection.db.collection('usershades');
  for await (const shade of shades.find({})) {
    const lists = shade.lists || {};
    let changed = false;
    for (const list of Object.values(lists)) {
      for (const entry of list || []) {
        if (!entry.addedAt) {
          entry.addedAt = shade.updatedAt || new Date();
          changed = true;
          entries += 1;
        }
      }
    }
    if (changed) await shades.updateOne({ _id: shade._id }, { $set: { lists } });
  }

  console.log(
    `  007: ${backfilled} items backfilled, ${rekeyed} typed items re-keyed, ${merged} merged, ` +
      `${entries} list entries dated.`,
  );
};

export default migration007;
