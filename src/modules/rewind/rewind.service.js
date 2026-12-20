import RewindCard from '../../models/RewindCard.js';
import RewindPrice from '../../models/RewindPrice.js';
import { nodeEnv } from '../../config/env.js';
import ApiError from '../../utils/ApiError.js';
import { resolveEntry, toPublicItem } from '../../services/catalog/index.js';
import { FIRST_YEAR, SERIES, SERIES_IDS } from '../../services/rewind/format.js';
import { matchItem } from '../../services/rewind/importer.js';
import { buildVisual } from '../../services/rewind/visualImport.js';
import { giphyConfigured, searchCommons, searchGiphy } from '../../services/rewind/media.js';
import { currentYear, highlightCards, isValidBorn, lifeYears } from '../../services/rewind/life.js';

// Rewind (Phase 40, spec §11.5). Public reads serve approved content only; demo content
// (scripts/seed-rewind-demo.js) is never served in production.

const notDemo = () => (nodeEnv === 'production' ? { isDemo: { $ne: true } } : {});
const approved = () => ({ status: 'approved', ...notDemo() });

const publicCard = (doc) => ({
  id: doc.cardId,
  year: doc.year,
  type: doc.type,
  tone: doc.tone,
  scope: doc.scope,
  title: doc.title,
  line: doc.line,
  detail: doc.detail || '',
  date: doc.date || null,
  item: doc.item
    ? {
        kind: doc.item.kind,
        title: doc.item.title,
        creator: doc.item.creator || '',
        film: doc.item.film || '',
        year: doc.item.year ?? null,
        catalog: doc.catalogItem?._id ? toPublicItem(doc.catalogItem) : null,
      }
    : null,
  sources: (doc.sources || []).map((s) => ({ title: s.title || '', url: s.url })),
  // Phase 44: the animated template and its image (with the credit the card must show).
  visual: doc.visual
    ? {
        template: doc.visual.template,
        params: doc.visual.params || {},
        image: doc.visual.image
          ? {
              source: doc.visual.image.source,
              url: doc.visual.image.url,
              mp4: doc.visual.image.mp4 || null,
              pageUrl: doc.visual.image.pageUrl || '',
              width: doc.visual.image.width ?? null,
              height: doc.visual.image.height ?? null,
              author: doc.visual.image.author || '',
              licence: doc.visual.image.licence || '',
            }
          : null,
        youtubeId: doc.visual.youtubeId || null,
      }
    : null,
});

const CATALOG_FIELDS = 'kind provider providerId title subtitle year thumbUrl verified';

const findCards = (filter) =>
  RewindCard.find(filter)
    .sort({ year: 1, order: 1, _id: 1 })
    .populate('catalogItem', CATALOG_FIELDS)
    .lean();

const pricesFor = async (years) => {
  const docs = await RewindPrice.find({ ...approved(), year: { $in: years } }).lean();
  const out = {};
  for (const d of docs) {
    out[d.year] ||= {};
    out[d.year][d.series] = { value: d.value, asOf: d.asOf || null };
  }
  return out;
};

/** GET /rewind/years → { first, last, years: [{ year, count }] } (count of approved cards). */
export const listYears = async () => {
  const last = currentYear();
  const counts = await RewindCard.aggregate([
    { $match: approved() },
    { $group: { _id: '$year', count: { $sum: 1 } } },
  ]);
  const byYear = new Map(counts.map((c) => [c._id, c.count]));
  const years = [];
  for (let y = FIRST_YEAR; y <= last; y += 1) years.push({ year: y, count: byYear.get(y) || 0 });
  return { first: FIRST_YEAR, last, years };
};

const assertYear = (year) => {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > currentYear())
    throw new ApiError(404, 'No Rewind for that year', [], 'REWIND_YEAR_UNKNOWN');
};

/** GET /rewind/:year → { year, cards, prices } */
export const getYear = async (year) => {
  assertYear(year);
  const [cards, prices] = await Promise.all([
    findCards({ ...approved(), year }),
    pricesFor([year]),
  ]);
  return { year, cards: cards.map(publicCard), prices: prices[year] || {} };
};

/** GET /rewind/life?born= → { born, stops: [{ year, age, label, cards, prices }] } */
export const getLife = async (born) => {
  if (!isValidBorn(born))
    throw new ApiError(400, 'Pick a year between 1940 and this year', [], 'REWIND_BORN_INVALID');
  const stops = lifeYears(born);
  const years = stops.map((s) => s.year);
  const [cards, prices] = await Promise.all([
    findCards({ ...approved(), year: { $in: years } }),
    pricesFor(years),
  ]);
  return {
    born,
    stops: stops.map((s) => ({
      ...s,
      cards: highlightCards(cards.filter((c) => c.year === s.year)).map(publicCard),
      prices: prices[s.year] || {},
    })),
  };
};

/** GET /rewind/prices → { series: { id: { label, unit, prefix, decimals, points: [{ year, value }] } } } */
export const getPrices = async () => {
  const docs = await RewindPrice.find(approved()).sort({ year: 1 }).lean();
  const series = {};
  for (const id of SERIES_IDS) {
    series[id] = {
      ...SERIES[id],
      points: docs.filter((d) => d.series === id).map((d) => ({ year: d.year, value: d.value })),
    };
  }
  return { series };
};

// ---------- Admin ----------

const adminCard = (doc) => ({
  ...publicCard(doc),
  _id: String(doc._id),
  order: doc.order,
  confidence: doc.confidence,
  reviewerNote: doc.reviewerNote || '',
  status: doc.status,
  edited: Boolean(doc.edited),
  match: doc.match,
  sourceFile: doc.sourceFile || '',
  isDemo: Boolean(doc.isDemo),
  reviewedAt: doc.reviewedAt || null,
  visualEdited: Boolean(doc.visualEdited),
  visualHint: doc.visual
    ? { giphyQuery: doc.visual.giphyQuery || '', note: doc.visual.note || '' }
    : { giphyQuery: '', note: '' },
});

/** GET /rewind/admin/summary → per year counts by status, and prices by status. */
export const adminSummary = async () => {
  const [cards, prices] = await Promise.all([
    RewindCard.aggregate([
      { $group: { _id: { year: '$year', status: '$status' }, count: { $sum: 1 } } },
    ]),
    RewindPrice.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);
  const years = {};
  for (const { _id, count } of cards) {
    years[_id.year] ||= { draft: 0, approved: 0, rejected: 0 };
    years[_id.year][_id.status] = count;
  }
  const priceCounts = { draft: 0, approved: 0, rejected: 0 };
  for (const { _id, count } of prices) priceCounts[_id] = count;
  return { first: FIRST_YEAR, last: currentYear(), years, prices: priceCounts };
};

/** GET /rewind/admin/cards?year=&status= */
export const adminCards = async ({ year, status }) => {
  const filter = {};
  if (year) filter.year = year;
  if (status) filter.status = status;
  return (await findCards(filter)).map(adminCard);
};

const loadCard = async (id) => {
  const doc = await RewindCard.findById(id);
  if (!doc) throw new ApiError(404, 'Card not found');
  return doc;
};
const fresh = async (id) => adminCard(await findCards({ _id: id }).then((r) => r[0]));

/** PATCH /rewind/admin/cards/:id — edit fields; an edited card is never overwritten by an import. */
export const updateCard = async (id, fields) => {
  const doc = await loadCard(id);
  const { reviewer_note: note, item, ...rest } = fields;
  Object.assign(doc, rest);
  if (note !== undefined) doc.reviewerNote = note;
  if (item !== undefined) {
    const before = doc.toObject().item || null;
    const key = (i) => (i ? [i.kind, i.title, i.creator || '', i.year ?? null].join('|') : '');
    const changed = key(before) !== key(item);
    doc.item = item;
    if (changed) {
      const catalogId = item ? await matchItem(item) : null;
      doc.catalogItem = catalogId;
      doc.match = !item ? 'none' : catalogId ? 'matched' : 'unmatched';
    }
  }
  if (doc.date && !String(doc.date).startsWith(String(doc.year)))
    throw new ApiError(400, `The date must be in ${doc.year}`, [], 'REWIND_DATE_YEAR');
  doc.edited = true;
  await doc.save();
  return fresh(doc._id);
};

/**
 * PATCH /rewind/admin/cards/:id/visual — the template, its parameters and the image. The image is
 * checked with its provider (Commons licence, GIPHY rating); an edited visual survives re-imports.
 * → { card, warnings }
 */
export const updateVisual = async (id, body) => {
  const doc = await loadCard(id);
  const before = doc.visual?.toObject?.() || doc.visual || {};
  let built;
  try {
    built = await buildVisual(doc.type, {
      ...body,
      giphyQuery: before.giphyQuery || '',
      note: before.note || '',
    });
  } catch (err) {
    throw new ApiError(err.status || 400, err.message, [], err.code || 'REWIND_VISUAL');
  }
  // An image the admin asked for and couldn't have is an error here, not a quiet warning.
  const asked = body.commonsUrl || body.giphyUrl || body.giphyId;
  if (asked && !built.visual.image)
    throw new ApiError(400, built.warnings[0] || 'That image can’t be used', [], 'REWIND_IMAGE');
  doc.visual = built.visual;
  doc.visualEdited = true;
  await doc.save();
  return { card: await fresh(doc._id), warnings: built.warnings };
};

/** GET /rewind/admin/media/:provider?q= — Commons or GIPHY search for the admin picker. */
export const searchMedia = async (provider, q) => {
  if (provider === 'giphy') {
    if (!giphyConfigured()) return { configured: false, results: [] };
    return { configured: true, results: await searchGiphy(q) };
  }
  return { configured: true, results: await searchCommons(q) };
};

/** approve | reject | draft (restore) */
export const setCardStatus = async (id, status, adminId) => {
  const doc = await loadCard(id);
  doc.status = status;
  doc.reviewedBy = status === 'draft' ? null : adminId;
  doc.reviewedAt = status === 'draft' ? null : new Date();
  await doc.save();
  return fresh(doc._id);
};

/** POST /rewind/admin/years/:year/approve-high — approve every high-confidence draft of a year. */
export const approveHighCards = async (year, adminId) => {
  const res = await RewindCard.updateMany(
    { year, status: 'draft', confidence: 'high' },
    { $set: { status: 'approved', reviewedBy: adminId, reviewedAt: new Date() } },
  );
  return { approved: res.modifiedCount };
};

/** POST /rewind/admin/reorder { year, ids } — ids in the new order (other cards keep theirs, after). */
export const reorderCards = async (year, ids) => {
  const docs = await RewindCard.find({ year }).select('_id').lean();
  const known = new Set(docs.map((d) => String(d._id)));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length)
    throw new ApiError(400, 'Some cards are not in that year', [], 'REWIND_ORDER');
  await RewindCard.bulkWrite(
    ids.map((id, i) => ({
      updateOne: { filter: { _id: id }, update: { $set: { order: (i + 1) * 10 } } },
    })),
  );
  return adminCards({ year });
};

/** POST /rewind/admin/cards/:id/match { provider, providerId } | { clear: true } */
export const setCardMatch = async (id, { provider, providerId, clear }) => {
  const doc = await loadCard(id);
  if (!doc.item) throw new ApiError(400, 'This card has no item to link', [], 'REWIND_NO_ITEM');
  if (clear) {
    doc.catalogItem = null;
    doc.match = 'unmatched';
  } else {
    const item = await resolveEntry(doc.item.kind, { provider, providerId });
    doc.catalogItem = item._id;
    doc.match = 'manual';
  }
  doc.edited = true;
  await doc.save();
  return fresh(doc._id);
};

const adminPrice = (d) => ({
  _id: String(d._id),
  series: d.series,
  year: d.year,
  value: d.value,
  asOf: d.asOf || null,
  method: d.method || '',
  source: d.source || { title: '', url: '' },
  confidence: d.confidence,
  note: d.note || '',
  status: d.status,
  edited: Boolean(d.edited),
  isDemo: Boolean(d.isDemo),
});

/** GET /rewind/admin/prices */
export const adminPrices = async () =>
  (await RewindPrice.find({}).sort({ series: 1, year: 1 }).lean()).map(adminPrice);

const loadPrice = async (id) => {
  const doc = await RewindPrice.findById(id);
  if (!doc) throw new ApiError(404, 'Price not found');
  return doc;
};

/** PATCH /rewind/admin/prices/:id { value, asOf, note, source } */
export const updatePrice = async (id, fields) => {
  const doc = await loadPrice(id);
  Object.assign(doc, fields, { edited: true });
  await doc.save();
  return adminPrice(doc.toObject());
};

export const setPriceStatus = async (id, status, adminId) => {
  const doc = await loadPrice(id);
  doc.status = status;
  doc.reviewedBy = status === 'draft' ? null : adminId;
  doc.reviewedAt = status === 'draft' ? null : new Date();
  await doc.save();
  return adminPrice(doc.toObject());
};

/** POST /rewind/admin/prices/approve-high */
export const approveHighPrices = async (adminId) => {
  const res = await RewindPrice.updateMany(
    { status: 'draft', confidence: 'high' },
    { $set: { status: 'approved', reviewedBy: adminId, reviewedAt: new Date() } },
  );
  return { approved: res.modifiedCount };
};
