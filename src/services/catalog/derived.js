// Fields every CatalogItem write must keep in step (spec §5.5): the prefix keys local search
// uses, the cleaned title reconcile compares, and the rank score search sorts by.
// Mongoose hooks don't run on findOneAndUpdate/bulkWrite, so writers call this explicitly.
import { cleanTitle, searchKeysFor } from './normalize.js';

export const BOOST_MAX = 3;

// What India is playing right now (Apple's most-played chart, Phase 12b) outranks ListenBrainz's
// listener counts, which lean old and Western: #1 scores 800k, #100 305k (Drake's best-known song
// on ListenBrainz has about 47k listeners). Leaving the chart drops the lift.
export const CHART_FLOOR = (chartRank) => (chartRank ? 300_000 + (101 - chartRank) * 5_000 : 0);

/** Listener count (or chart position), lifted by an admin boost (each level ×10). */
export const rankScore = (popularity = 0, boost = 0, chartRank = null) =>
  Math.round(
    (Math.max(0, popularity || 0, CHART_FLOOR(chartRank)) + 100) *
      10 ** Math.min(BOOST_MAX, Math.max(0, boost || 0)),
  );

export const derivedFields = ({
  kind,
  provider,
  title,
  creatorNames = [],
  aliases = [],
  popularity = 0,
  boost = 0,
  chartRank = null,
}) => ({
  // Typed items are never search results; they're found through reconcile instead.
  searchKeys: provider === 'text' ? [] : searchKeysFor([title, ...creatorNames, ...aliases]),
  cleanTitle: cleanTitle(kind, title),
  rankScore: rankScore(popularity, boost, chartRank),
});
