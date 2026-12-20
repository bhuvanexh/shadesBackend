import RewindCard from '../../models/RewindCard.js';
import RewindPrice from '../../models/RewindPrice.js';
import { resolveEntry, searchCatalog } from '../catalog/index.js';
import { normalizeText } from '../catalog/normalize.js';
import { checkPricesFile, checkYearFile } from './format.js';

// Rewind import (Phase 40, spec §11.5). Files are checked by format.js first; this writes them.
// Everything lands as a draft. A card or price an admin has reviewed (approved, rejected) or edited
// is never overwritten by a re-import: the report says it was kept.

const ORDER_STEP = 10;

const reviewed = (doc) => doc && (doc.edited || doc.status !== 'draft');

const near = (a, b) => a == null || b == null || Math.abs(a - b) <= 1;
const mentions = (subtitle, creator) =>
  !creator || normalizeText(subtitle || '').includes(normalizeText(creator).split(' ')[0] || '');

/**
 * Find a card's item in the catalogue (the same search the picker uses; no AI).
 * → CatalogItem _id, or null when nothing fits.
 */
export const matchItem = async (item) => {
  if (!item) return null;
  let hits;
  try {
    hits = await searchCatalog(item.kind, item.title);
  } catch {
    return null;
  }
  const real = hits.filter((h) => h.verified !== false && h.provider !== 'text');
  const want = normalizeText(item.title);
  const sameTitle = real.filter((h) => normalizeText(h.title) === want);
  const pool = sameTitle.length ? sameTitle : real;
  const best =
    pool.find((h) => near(h.year, item.year) && mentions(h.subtitle, item.creator)) ||
    (sameTitle.length ? pool.find((h) => near(h.year, item.year)) : null);
  if (!best) return null;
  try {
    const doc = await resolveEntry(item.kind, {
      provider: best.provider,
      providerId: best.providerId,
    });
    return doc?._id || null;
  } catch {
    return null;
  }
};

const cardFields = (card, year, index, file) => ({
  year,
  order: (index + 1) * ORDER_STEP,
  type: card.type,
  tone: card.tone,
  scope: card.scope,
  title: card.title,
  line: card.line,
  detail: card.detail || '',
  date: card.date || null,
  item: card.item || null,
  sources: card.sources,
  confidence: card.confidence,
  reviewerNote: card.reviewer_note || '',
  sourceFile: file,
});

/**
 * Import one checked year file. apply=false is a dry run (nothing written, nothing matched).
 * → { year, created, updated, kept, matched, unmatched }
 */
export const importYear = async (value, { apply = false, file = '', match = true } = {}) => {
  const report = { year: value.year, created: 0, updated: 0, kept: [], matched: 0, unmatched: [] };
  const existing = await RewindCard.find({ cardId: { $in: value.cards.map((c) => c.id) } }).lean();
  const byId = new Map(existing.map((d) => [d.cardId, d]));

  for (const [index, card] of value.cards.entries()) {
    const doc = byId.get(card.id);
    if (reviewed(doc)) {
      report.kept.push(card.id);
      continue;
    }
    if (doc) report.updated += 1;
    else report.created += 1;
    if (!apply) continue;

    const fields = cardFields(card, value.year, index, file);
    const itemChanged = JSON.stringify(doc?.item || null) !== JSON.stringify(fields.item);
    if (!doc || itemChanged) {
      const id = match ? await matchItem(fields.item) : null;
      fields.catalogItem = id;
      fields.match = !fields.item ? 'none' : id ? 'matched' : 'unmatched';
    }
    if (fields.match === 'matched') report.matched += 1;
    if (fields.match === 'unmatched') report.unmatched.push(card.id);
    await RewindCard.updateOne(
      { cardId: card.id },
      { $set: fields, $setOnInsert: { cardId: card.id, status: 'draft' } },
      { upsert: true },
    );
  }
  return report;
};

/** Import a checked prices file. → { created, updated, kept } */
export const importPrices = async (value, { apply = false } = {}) => {
  const report = { created: 0, updated: 0, kept: [] };
  for (const [series, data] of Object.entries(value.series)) {
    for (const point of data.points) {
      const doc = await RewindPrice.findOne({ series, year: point.year }).lean();
      if (reviewed(doc)) {
        report.kept.push(`${series} ${point.year}`);
        continue;
      }
      if (doc) report.updated += 1;
      else report.created += 1;
      if (!apply) continue;
      await RewindPrice.updateOne(
        { series, year: point.year },
        {
          $set: {
            value: point.value,
            asOf: point.as_of || null,
            method: data.method || '',
            source: point.source,
            confidence: point.confidence,
            note: point.note || '',
          },
          $setOnInsert: { series, year: point.year, status: 'draft' },
        },
        { upsert: true },
      );
    }
  }
  return report;
};

/**
 * Check and import a set of files given as [{ name, data }] (parsed JSON).
 * rewind-prices.json is the prices file; every other file is a year file.
 * → [{ name, kind: 'year' | 'prices', ok, errors, warnings, report }]
 */
export const importFiles = async (files, { apply = false, match = true } = {}) => {
  const results = [];
  for (const { name, data } of files) {
    const isPrices = /prices/i.test(name);
    const check = isPrices ? checkPricesFile(data) : checkYearFile(data);
    const result = { name, kind: isPrices ? 'prices' : 'year', ...check, report: null };
    delete result.value;
    if (check.ok) {
      result.report = isPrices
        ? await importPrices(check.value, { apply })
        : await importYear(check.value, { apply, file: name, match });
    }
    results.push(result);
  }
  return results;
};
