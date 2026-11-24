import 'dotenv/config';

// Keep the user's regular .env untouched; this explicit local command points the
// API at the bundled Compose database regardless of an Atlas MONGO_URI in .env.
process.env.MONGO_URI = process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
await import('./server.js');

// Development only: re-date the demo events around today (they were dated for the seed's day).
const { refreshDemoEvents } = await import('./src/services/demo/refreshDemoEvents.js');
try {
  const result = await refreshDemoEvents({ uri: process.env.MONGO_URI });
  if (result.skipped === 'no demo seed')
    console.log('[demo] No demo data yet. Run npm run seed:demo to add demo people and events.');
  else if (!result.skipped)
    console.log(
      `[demo] Demo events re-dated around now: ${result.plans} plans (${result.ongoing} on now), ${result.series} weekly series.`,
    );
} catch (err) {
  console.warn(`[demo] Could not refresh demo events: ${err?.message || err}`);
}
