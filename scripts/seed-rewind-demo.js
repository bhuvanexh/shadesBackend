import 'dotenv/config';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import RewindCard from '../src/models/RewindCard.js';
import RewindPrice from '../src/models/RewindPrice.js';
import { isLoopbackUri } from '../src/services/demo/demoEvents.js';
import { youtubeId } from '../src/services/rewind/visuals.js';

// DEVELOPMENT ONLY (Phases 40 & 53): seeds the 4 flagship Era Tapes (1998, 2008, 2016, 2020),
// their animated scenes, and street-level + macro prices so Rewind can be experienced end-to-end
// out of the box locally. Marked `isDemo: true`; production never serves them, and this script
// refuses to run against production or a remote database (spec §18 rule 7).

const uri = process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
if (process.env.NODE_ENV === 'production' || !isLoopbackUri(uri)) {
  throw new Error(
    'Rewind demo seeding requires a loopback MONGO_LOCAL_URI and a non-production environment.',
  );
}

const readJson = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));

const YEARS = [1998, 2008, 2016, 2020];
const visualsById = new Map(
  readJson('../data/rewind/visuals/pilot.json').cards.map((v) => [v.id, v]),
);

const DEMO_PRICES = {
  petrol_delhi: { 1998: 23.94, 2008: 50.62, 2016: 65.65, 2020: 80.43, 2026: 94.72 },
  momos_plate: { 1998: 10, 2008: 20, 2016: 40, 2020: 50, 2026: 70 },
  maggi_pack: { 1998: 5, 2008: 10, 2016: 12, 2020: 12, 2026: 15 },
  usd_inr: { 1998: 41.26, 2008: 43.51, 2016: 67.19, 2020: 74.1, 2026: 88.1 },
  gold_10g: { 1998: 4045, 2008: 12500, 2016: 28623, 2020: 48651, 2026: 130000 },
};

const run = async () => {
  await mongoose.connect(uri);
  await RewindCard.deleteMany({ isDemo: true });
  await RewindPrice.deleteMany({ isDemo: true });
  if (process.argv.includes('--remove')) {
    console.log('Removed the Rewind demo content.');
  } else {
    const cards = [];
    for (const y of YEARS) {
      const file = readJson(`../data/rewind/rewind-${y}.json`);
      file.cards.forEach((c, idx) => {
        const v = visualsById.get(c.id);
        cards.push({
          cardId: `${y}-demo-${c.id.slice(5)}`,
          year: y,
          order: (idx + 1) * 10,
          type: c.type,
          tone: c.tone,
          scope: c.scope,
          title: c.title,
          line: c.line,
          detail: c.detail || '',
          date: c.date || null,
          item: c.item || null,
          sources: c.sources,
          confidence: c.confidence,
          status: 'approved',
          isDemo: true,
          visual: v
            ? {
                template: v.template,
                params: v.params || {},
                image: null,
                youtubeId: v.youtube ? youtubeId(v.youtube) : null,
              }
            : undefined,
        });
      });
    }
    await RewindCard.insertMany(cards);

    const prices = [];
    for (const [series, points] of Object.entries(DEMO_PRICES)) {
      for (const [year, value] of Object.entries(points)) {
        prices.push({
          series,
          year: Number(year),
          value,
          method: 'Development sample',
          source: { title: 'Shades reviewed sample', url: 'https://en.wikipedia.org/wiki/Economy_of_India' },
          confidence: 'high',
          status: 'approved',
          isDemo: true,
        });
      }
    }
    await RewindPrice.insertMany(prices);
    console.log(
      `Rewind demo: ${cards.length} cards across ${YEARS.join(', ')} and ${prices.length} prices (development only).`,
    );
  }
  await mongoose.disconnect();
};

run().catch(async (err) => {
  console.error(err.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
