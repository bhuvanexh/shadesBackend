// "What India is playing" (spec §5.5, Phase 12b): Apple's most-played chart for India, songs and
// albums, read once a day into the hot set. Chart items rank above ListenBrainz's listener counts
// in local search (derived.js CHART_FLOOR) and drop back when they leave the chart. An item the
// catalogue already has (same title and main artist, from MusicBrainz or a pick) is lifted in
// place instead of being added twice.
import CatalogItem from '../../models/CatalogItem.js';
import { catalog as catalogConfig } from '../../config/env.js';
import { withJobLock } from './jobLock.js';
import { derivedFields } from './derived.js';
import { createFromHit, sameItemElsewhere } from './index.js';
import { catalogKey } from '../../models/CatalogItem.js';
import * as itunes from './itunes.js';
import * as itunesMock from './itunesMock.js';

const JOB = 'catalog-charts';
const source = () => (catalogConfig.mock ? itunesMock : itunes);

const rerank = async (item, chartRank) => {
  const { rankScore } = derivedFields({ ...item, chartRank });
  await CatalogItem.updateOne(
    { _id: item._id },
    { $set: { chartRank, chartAt: chartRank ? new Date() : null, rankScore } },
  );
};

export const refreshIndiaCharts = async ({ log = () => {} } = {}) =>
  withJobLock(JOB, 10 * 60 * 1000, async () => {
    const hits = [
      ...(await source().mostPlayedInIndia('songs', 100)),
      ...(await source().mostPlayedInIndia('albums', 100)),
    ];
    if (!hits.length) return { charted: 0, added: 0, dropped: 0 }; // feed down: keep yesterday's
    const onChart = new Set();
    let added = 0;
    for (const hit of hits) {
      let item =
        (await CatalogItem.findOne({
          key: catalogKey(hit.provider, hit.kind, hit.providerId),
        }).lean()) ||
        (await sameItemElsewhere(hit))?.toObject?.() ||
        null;
      if (!item) {
        item = (await createFromHit(hit, { source: 'chart' })).toObject();
        added += 1;
      }
      onChart.add(String(item._id));
      await rerank(item, hit.chartRank);
    }
    // Off the chart since the last run: back to their normal rank.
    const gone = await CatalogItem.find({
      chartRank: { $ne: null },
      _id: { $nin: [...onChart] },
    }).lean();
    for (const item of gone) await rerank(item, null);
    const summary = { charted: onChart.size, added, dropped: gone.length };
    log(`India chart: ${summary.charted} on the chart, ${added} new, ${gone.length} dropped off`);
    return summary;
  });
