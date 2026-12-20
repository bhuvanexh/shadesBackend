import { describe, expect, it } from 'vitest';
import supertest from 'supertest';

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: RewindCard } = await import('../src/models/RewindCard.js');
const { default: RewindPrice } = await import('../src/models/RewindPrice.js');
const { importFiles } = await import('../src/services/rewind/importer.js');
const { signToken } = await import('../src/utils/jwt.js');
const { useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const as = (u) => ({ Authorization: `Bearer ${signToken({ id: String(u._id) })}` });

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `rw-${n}`,
    email: `rw${n}@example.com`,
    username: `rewinder_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    ...over,
  });
};

const card = (id, over = {}) => ({
  id,
  type: 'launch',
  tone: 'positive',
  scope: 'india',
  title: `Title ${id}`,
  line: 'A line.',
  sources: [{ title: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/India' }],
  confidence: 'high',
  ...over,
});
const yearFile = (year, cards) => ({ name: `rewind-${year}.json`, data: { year, cards } });
const prices = {
  name: 'rewind-prices.json',
  data: {
    series: {
      usd_inr: {
        method: 'Calendar-year average',
        points: [
          {
            year: 2008,
            value: 43.5,
            source: { title: 'RBI', url: 'https://rbi.org.in' },
            confidence: 'high',
          },
          {
            year: 2009,
            value: 48.4,
            source: { title: 'RBI', url: 'https://rbi.org.in' },
            confidence: 'low',
          },
        ],
      },
    },
  },
};

describe('Rewind import', () => {
  it('dry run writes nothing; apply writes drafts', async () => {
    const files = [yearFile(2008, [card('2008-a'), card('2008-b', { confidence: 'low' })]), prices];
    const dry = await importFiles(files, { apply: false, match: false });
    expect(dry[0].report).toMatchObject({ created: 2 });
    expect(await RewindCard.countDocuments()).toBe(0);

    await importFiles(files, { apply: true, match: false });
    expect(await RewindCard.countDocuments({ status: 'draft' })).toBe(2);
    expect(await RewindPrice.countDocuments({ status: 'draft' })).toBe(2);
  });

  it('never overwrites a reviewed or edited card', async () => {
    await importFiles([yearFile(2008, [card('2008-a'), card('2008-b')])], {
      apply: true,
      match: false,
    });
    await RewindCard.updateOne({ cardId: '2008-a' }, { status: 'approved' });
    await RewindCard.updateOne({ cardId: '2008-b' }, { edited: true, title: 'Mine' });
    const [r] = await importFiles(
      [yearFile(2008, [card('2008-a', { title: 'New' }), card('2008-b', { title: 'New' })])],
      {
        apply: true,
        match: false,
      },
    );
    expect(r.report.kept).toEqual(['2008-a', '2008-b']);
    expect((await RewindCard.findOne({ cardId: '2008-b' })).title).toBe('Mine');
  });

  it('refuses a broken file', async () => {
    const [r] = await importFiles([yearFile(2008, [card('2009-wrong')])], {
      apply: true,
      match: false,
    });
    expect(r.ok).toBe(false);
    expect(await RewindCard.countDocuments()).toBe(0);
  });
});

describe('Rewind API', () => {
  const seed = async () => {
    await importFiles(
      [
        yearFile(2008, [
          card('2008-a', { type: 'film' }),
          card('2008-b', { tone: 'negative', type: 'tragedy' }),
        ]),
        prices,
      ],
      {
        apply: true,
        match: false,
      },
    );
  };

  it('serves approved content only, with no account', async () => {
    await seed();
    await RewindCard.updateOne({ cardId: '2008-a' }, { status: 'approved' });
    await RewindPrice.updateOne({ series: 'usd_inr', year: 2008 }, { status: 'approved' });

    const years = await request.get('/api/v1/rewind/years').expect(200);
    expect(years.body.data.years.find((y) => y.year === 2008).count).toBe(1);
    expect(years.body.data.first).toBe(1995);

    const year = await request.get('/api/v1/rewind/2008').expect(200);
    expect(year.body.data.cards.map((c) => c.id)).toEqual(['2008-a']);
    expect(year.body.data.prices).toEqual({ usd_inr: { value: 43.5, asOf: null } });
    expect(year.body.data.cards[0]).not.toHaveProperty('status');

    const all = await request.get('/api/v1/rewind/prices').expect(200);
    expect(all.body.data.series.usd_inr.points).toEqual([{ year: 2008, value: 43.5 }]);

    const life = await request.get('/api/v1/rewind/life?born=1998').expect(200);
    expect(life.body.data.stops.find((s) => s.year === 2008).cards.map((c) => c.id)).toEqual([
      '2008-a',
    ]);

    await request.get('/api/v1/rewind/1990').expect(404);
    await request.get('/api/v1/rewind/life?born=1800').expect(400);
  });

  it('keeps the admin routes for admins', async () => {
    await seed();
    const user = await person();
    await request.get('/api/v1/rewind/admin/summary').expect(401);
    await request.get('/api/v1/rewind/admin/summary').set(as(user)).expect(403);
  });

  it('lets an admin review, edit, reorder and bulk-approve', async () => {
    await seed();
    const admin = await person({ role: 'admin' });
    const h = as(admin);
    const summary = await request.get('/api/v1/rewind/admin/summary').set(h).expect(200);
    expect(summary.body.data.years['2008']).toEqual({ draft: 2, approved: 0, rejected: 0 });

    const list = await request.get('/api/v1/rewind/admin/cards?year=2008').set(h).expect(200);
    const [a, b] = list.body.data;

    const edited = await request
      .patch(`/api/v1/rewind/admin/cards/${a._id}`)
      .set(h)
      .send({ title: 'Edited title' })
      .expect(200);
    expect(edited.body.data).toMatchObject({ title: 'Edited title', edited: true });
    await request
      .patch(`/api/v1/rewind/admin/cards/${a._id}`)
      .set(h)
      .send({ line: 'x'.repeat(141) })
      .expect(400);
    await request
      .patch(`/api/v1/rewind/admin/cards/${a._id}`)
      .set(h)
      .send({ date: '2007-01' })
      .expect(400);

    await request
      .post(`/api/v1/rewind/admin/cards/${b._id}/status`)
      .set(h)
      .send({ status: 'rejected' })
      .expect(200);
    const bulk = await request
      .post('/api/v1/rewind/admin/years/2008/approve-high')
      .set(h)
      .expect(200);
    expect(bulk.body.data.approved).toBe(1);

    const order = await request
      .post('/api/v1/rewind/admin/reorder')
      .set(h)
      .send({ year: 2008, ids: [b._id, a._id] })
      .expect(200);
    expect(order.body.data.map((c) => c._id)).toEqual([b._id, a._id]);

    const highPrices = await request
      .post('/api/v1/rewind/admin/prices/approve-high')
      .set(h)
      .expect(200);
    expect(highPrices.body.data.approved).toBe(1);
  });

  it('shows demo content outside production (production filters isDemo)', async () => {
    await seed();
    await RewindCard.updateOne({ cardId: '2008-a' }, { status: 'approved', isDemo: true });
    const env = await import('../src/config/env.js');
    expect(env.nodeEnv).toBe('test');
    // Outside production demo content shows (development builds the UI against it).
    const res = await request.get('/api/v1/rewind/2008').expect(200);
    expect(res.body.data.cards).toHaveLength(1);
  });

  it('draws share images for approved cards only', async () => {
    await seed();
    await request.get('/api/v1/cards/rewind/card/2008-a.png').expect(404);
    await RewindCard.updateOne({ cardId: '2008-a' }, { status: 'approved' });
    const png = await request.get('/api/v1/cards/rewind/card/2008-a.png').expect(200);
    expect(png.headers['content-type']).toMatch(/png/);
    await request.get('/api/v1/cards/rewind/life/1998.png').expect(200);
    await RewindCard.updateOne({ cardId: '2008-b' }, { status: 'approved' }); // a tragedy
    await request.get('/api/v1/cards/rewind/card/2008-b.png').expect(404);
  }, 60_000);
});
