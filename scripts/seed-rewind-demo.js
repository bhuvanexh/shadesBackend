import 'dotenv/config';
import mongoose from 'mongoose';
import RewindCard from '../src/models/RewindCard.js';
import RewindPrice from '../src/models/RewindPrice.js';
import { isLoopbackUri } from '../src/services/demo/demoEvents.js';

// DEVELOPMENT ONLY (Phase 40): a few approved sample Rewind cards and prices so the UI can be built
// before the real, reviewed content arrives. Marked isDemo; production never serves them, and this
// script refuses to run against production or a remote database (spec §18 rule 7).
//   npm run seed:rewind-demo            add or refresh the samples
//   npm run seed:rewind-demo -- --remove

const uri = process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
if (process.env.NODE_ENV === 'production' || !isLoopbackUri(uri)) {
  throw new Error(
    'Rewind demo seeding requires a loopback MONGO_LOCAL_URI and a non-production environment.',
  );
}

const wiki = (page) => [
  { title: `${page.replace(/_/g, ' ')} – Wikipedia`, url: `https://en.wikipedia.org/wiki/${page}` },
];
const card = (year, slug, fields) => ({
  cardId: `${year}-demo-${slug}`,
  year,
  confidence: 'high',
  ...fields,
});

const CARDS = [
  card(1998, 'kuch-kuch-hota-hai', {
    type: 'film',
    tone: 'positive',
    scope: 'india',
    title: 'Kuch Kuch Hota Hai',
    line: 'Friendship bands, a basketball court and "Rahul, naam toh suna hoga". The year’s biggest Hindi film.',
    item: { kind: 'film', title: 'Kuch Kuch Hota Hai', creator: 'Karan Johar', year: 1998 },
    sources: wiki('Kuch_Kuch_Hota_Hai'),
  }),
  card(1998, 'chaiyya-chaiyya', {
    type: 'song',
    tone: 'positive',
    scope: 'india',
    title: 'Chaiyya Chaiyya',
    line: 'A song shot on the roof of a moving train. Everyone tried the steps; nobody tried the train.',
    item: {
      kind: 'song',
      title: 'Chaiyya Chaiyya',
      creator: 'Sukhwinder Singh',
      film: 'Dil Se..',
      year: 1998,
    },
    sources: wiki('Chaiyya_Chaiyya'),
  }),
  card(1998, 'pokhran-ii', {
    type: 'world',
    tone: 'neutral',
    scope: 'india',
    title: 'Pokhran-II',
    line: 'India carries out five nuclear tests in the Rajasthan desert in May.',
    date: '1998-05',
    sources: wiki('Pokhran-II'),
  }),
  card(1998, 'desert-storm', {
    type: 'sport',
    tone: 'positive',
    scope: 'india',
    title: 'Desert Storm in Sharjah',
    line: 'A sandstorm stops play, then Sachin Tendulkar doesn’t. Two centuries in three days.',
    date: '1998-04',
    sources: wiki('1997–98_Coca-Cola_Cup'),
  }),
  card(1998, 'vajpayee-pm', {
    type: 'politics',
    tone: 'neutral',
    scope: 'india',
    title: 'A new government',
    line: 'The BJP-led coalition forms the government after the general election; Atal Bihari Vajpayee becomes Prime Minister.',
    date: '1998-03',
    sources: wiki('1998_Indian_general_election'),
  }),
  card(2008, 'ghajini', {
    type: 'film',
    tone: 'positive',
    scope: 'india',
    title: 'Ghajini',
    line: 'Tattoos, Polaroids and a shaved head. The first Hindi film to cross ₹100 crore in India.',
    item: { kind: 'film', title: 'Ghajini', creator: 'A.R. Murugadoss', year: 2008 },
    sources: wiki('Ghajini_(2008_film)'),
  }),
  card(2008, 'iphone-3g-india', {
    type: 'launch',
    tone: 'positive',
    scope: 'india',
    title: 'The iPhone reaches India',
    line: 'The iPhone 3G arrives in August. Almost nobody can afford it. Everyone wants one.',
    date: '2008-08',
    sources: wiki('IPhone_3G'),
  }),
  card(2008, 'ipl-begins', {
    type: 'sport',
    tone: 'positive',
    scope: 'india',
    title: 'The IPL begins',
    line: 'Cheerleaders, strategic time-outs and cricket at night. Rajasthan Royals win the first season.',
    date: '2008-04',
    sources: wiki('2008_Indian_Premier_League'),
  }),
  card(2008, 'mumbai-attacks', {
    type: 'tragedy',
    tone: 'negative',
    scope: 'india',
    title: '26/11',
    line: 'Coordinated attacks across Mumbai over four days in November kill 166 people.',
    date: '2008-11-26',
    sources: wiki('2008_Mumbai_attacks'),
  }),
  card(2020, 'lockdown', {
    type: 'tragedy',
    tone: 'negative',
    scope: 'india',
    title: 'The lockdown',
    line: 'On 24 March, India is told to stay home for 21 days. It lasts much longer.',
    date: '2020-03-24',
    sources: wiki('COVID-19_lockdown_in_India'),
  }),
  card(2020, 'reels', {
    type: 'launch',
    tone: 'neutral',
    scope: 'india',
    title: 'Reels arrive',
    line: 'TikTok is banned in June; Instagram Reels launches in India weeks later.',
    date: '2020-07',
    sources: wiki('Instagram'),
  }),
  card(2020, 'irrfan-khan', {
    type: 'loss',
    tone: 'negative',
    scope: 'india',
    title: 'Irrfan Khan',
    line: 'One of India’s finest actors dies in April, aged 53.',
    date: '2020-04-29',
    sources: wiki('Irrfan_Khan'),
  }),
  card(2020, 'tanhaji', {
    type: 'film',
    tone: 'positive',
    scope: 'india',
    title: 'Tanhaji',
    line: 'The last big theatre night out for a long time. The year’s highest-grossing Hindi film.',
    item: { kind: 'film', title: 'Tanhaji', creator: 'Om Raut', year: 2020 },
    sources: wiki('Tanhaji'),
  }),
];

// Rough sample values for the chart in development; the real series is reviewed content.
const PRICES = {
  petrol_delhi: { 1998: 23.94, 2008: 50.62, 2020: 80.43, 2026: 94.72 },
  usd_inr: { 1998: 41.26, 2008: 43.51, 2020: 74.1, 2026: 88.1 },
  gold_10g: { 1998: 4045, 2008: 12500, 2020: 48651, 2026: 130000 },
};

const run = async () => {
  await mongoose.connect(uri);
  await RewindCard.deleteMany({ isDemo: true });
  await RewindPrice.deleteMany({ isDemo: true });
  if (process.argv.includes('--remove')) {
    console.log('Removed the Rewind demo content.');
  } else {
    await RewindCard.insertMany(
      CARDS.map((c, i) => ({
        ...c,
        order: (i + 1) * 10,
        status: 'approved',
        isDemo: true,
        match: c.item ? 'unmatched' : 'none',
      })),
    );
    const prices = Object.entries(PRICES).flatMap(([series, byYear]) =>
      Object.entries(byYear).map(([year, value]) => ({
        series,
        year: Number(year),
        value,
        status: 'approved',
        confidence: 'medium',
        source: { title: 'Development sample', url: 'https://example.com' },
        isDemo: true,
      })),
    );
    await RewindPrice.insertMany(prices);
    console.log(
      `Rewind demo: ${CARDS.length} cards and ${prices.length} prices (development only).`,
    );
  }
  await mongoose.disconnect();
};

run().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
