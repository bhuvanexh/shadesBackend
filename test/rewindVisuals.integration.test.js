import { afterEach, describe, expect, it } from 'vitest';
import supertest from 'supertest';

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: RewindCard } = await import('../src/models/RewindCard.js');
const { importFiles } = await import('../src/services/rewind/importer.js');
const { checkVisualsFile, importVisuals } = await import('../src/services/rewind/visualImport.js');
const { setMediaFetch } = await import('../src/services/rewind/media.js');
const { signToken } = await import('../src/utils/jwt.js');
const { useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const as = (u) => ({ Authorization: `Bearer ${signToken({ id: String(u._id) })}` });
afterEach(() => setMediaFetch(null));

// A stand-in for Wikimedia Commons: two free files and one non-free.
const COMMONS = {
  'File:Dalgona coffee.jpg': { licence: 'CC BY-SA 4.0', artist: '<a href="#">Kguirnela</a>' },
  'File:Sharjah Cricket Stadium.jpg': { licence: 'CC BY-SA 4.0', artist: 'Sanober Ahmed' },
  'File:Poster.jpg': { licence: 'Fair use', artist: 'A studio' },
};
const fakeCommons = (provider, url, { params }) => {
  if (provider !== 'commons') throw new Error('unexpected ' + provider);
  const f = COMMONS[params.titles];
  return {
    query: {
      pages: [
        f
          ? {
              title: params.titles,
              imageinfo: [
                {
                  thumburl: `https://upload.wikimedia.org/thumb/${encodeURIComponent(params.titles)}`,
                  thumbwidth: 1080,
                  thumbheight: 720,
                  descriptionurl: `https://commons.wikimedia.org/wiki/${params.titles.replace(/ /g, '_')}`,
                  extmetadata: {
                    LicenseShortName: { value: f.licence },
                    Artist: { value: f.artist },
                  },
                },
              ],
            }
          : { title: params.titles, missing: true },
      ],
    },
  };
};

const card = (id, type, over = {}) => ({
  id,
  type,
  tone: type === 'loss' ? 'negative' : 'positive',
  scope: 'india',
  title: `Title ${id}`,
  line: 'A line.',
  sources: [{ title: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/India' }],
  confidence: 'high',
  ...over,
});
const seedYear = () =>
  importFiles(
    [
      {
        name: 'rewind-2020.json',
        data: {
          year: 2020,
          cards: [
            card('2020-dalgona', 'vibe'),
            card('2020-irrfan', 'loss'),
            card('2020-ipl', 'sport'),
          ],
        },
      },
    ],
    { apply: true, match: false },
  );
const visuals = {
  cards: [
    {
      id: '2020-dalgona',
      template: 'sticker',
      params: { caption: 'Whisk until your arm gives up' },
      commons: { url: 'https://commons.wikimedia.org/wiki/File:Dalgona_coffee.jpg' },
      giphy: { query: 'dalgona whisk', url: null },
      youtube: null,
    },
    {
      id: '2020-irrfan',
      template: 'sticker',
      params: {},
      commons: { url: 'https://commons.wikimedia.org/wiki/File:Dalgona_coffee.jpg' },
      youtube: 'https://www.youtube.com/watch?v=PMCu0JtizCk',
    },
    {
      id: '2020-ipl',
      template: 'scoreboard',
      params: {
        left: 'Mumbai Indians',
        right: 'Delhi Capitals',
        score: 'won by 5 wickets',
        effect: 'confetti',
      },
      commons: { url: 'https://commons.wikimedia.org/wiki/File:Poster.jpg' },
    },
    { id: '2020-nope', template: 'remember' },
  ],
};

describe('rewind visuals import', () => {
  it('checks the file: unknown templates and duplicates are errors', () => {
    expect(checkVisualsFile(visuals).ok).toBe(true);
    expect(checkVisualsFile({ cards: [{ id: 'a', template: 'hologram' }] }).ok).toBe(false);
    expect(
      checkVisualsFile({
        cards: [
          { id: 'a', template: 'record' },
          { id: 'a', template: 'record' },
        ],
      }).errors[0],
    ).toMatch(/twice/);
  });

  it('sets templates and images; losses stay quiet; non-free images are dropped', async () => {
    await seedYear();
    setMediaFetch(fakeCommons);
    const rep = await importVisuals(checkVisualsFile(visuals).value, { apply: true });
    expect(rep.set).toBe(3);
    expect(rep.missing).toEqual(['2020-nope']);
    const dal = await RewindCard.findOne({ cardId: '2020-dalgona' }).lean();
    expect(dal.visual).toMatchObject({
      template: 'sticker',
      params: { caption: 'Whisk until your arm gives up' },
      giphyQuery: 'dalgona whisk',
      image: { source: 'commons', author: 'Kguirnela', licence: 'CC BY-SA 4.0' },
    });
    const irrfan = await RewindCard.findOne({ cardId: '2020-irrfan' }).lean();
    expect(irrfan.visual).toMatchObject({ template: 'remember', image: null, youtubeId: null });
    const ipl = await RewindCard.findOne({ cardId: '2020-ipl' }).lean();
    expect(ipl.visual.image).toBeNull();
    expect(rep.warnings.some((w) => w.id === '2020-ipl' && /licence/.test(w.warning))).toBe(true);
  });

  it('a visual edited in admin survives a re-import, and the public year shows it', async () => {
    await seedYear();
    setMediaFetch(fakeCommons);
    const admin = await User.create({
      role: 'admin',
      googleSub: 'rv-admin',
      email: 'rv@example.com',
      username: 'rv_admin',
      avatarId: 'av03',
      ageConfirmedAt: new Date(),
    });
    const doc = await RewindCard.findOne({ cardId: '2020-ipl' });
    const res = await request
      .patch(`/api/v1/rewind/admin/cards/${doc._id}/visual`)
      .set(as(admin))
      .send({
        template: 'scoreboard',
        params: { left: 'MI', right: 'DC', score: '5 wickets', effect: 'confetti' },
        commonsUrl: 'https://commons.wikimedia.org/wiki/File:Sharjah_Cricket_Stadium.jpg',
        youtubeUrl: null,
      })
      .expect(200);
    expect(res.body.data.card.visual.image).toMatchObject({
      source: 'commons',
      author: 'Sanober Ahmed',
    });
    expect(res.body.data.card.visualEdited).toBe(true);

    // A non-free image asked for by hand is refused.
    await request
      .patch(`/api/v1/rewind/admin/cards/${doc._id}/visual`)
      .set(as(admin))
      .send({
        template: 'poster',
        params: {},
        commonsUrl: 'https://commons.wikimedia.org/wiki/File:Poster.jpg',
      })
      .expect(400);
    // Bad parameters are refused.
    await request
      .patch(`/api/v1/rewind/admin/cards/${doc._id}/visual`)
      .set(as(admin))
      .send({ template: 'metro', params: { line: 'red', stations: [] } })
      .expect(400);

    const rep = await importVisuals(checkVisualsFile(visuals).value, { apply: true });
    expect(rep.kept).toEqual(['2020-ipl']);

    await RewindCard.updateMany({}, { $set: { status: 'approved' } });
    const year = (await request.get('/api/v1/rewind/2020').expect(200)).body.data;
    const ipl = year.cards.find((c) => c.id === '2020-ipl');
    expect(ipl.visual).toMatchObject({ template: 'scoreboard', params: { left: 'MI' } });
    expect(ipl.visual).not.toHaveProperty('giphyQuery');
  });

  it('media search: admin only; GIF search reports when there is no key', async () => {
    const user = await User.create({
      role: 'user',
      googleSub: 'rv-user',
      email: 'rvu@example.com',
      username: 'rv_user',
      avatarId: 'av03',
      ageConfirmedAt: new Date(),
    });
    await request.get('/api/v1/rewind/admin/media/giphy?q=coffee').set(as(user)).expect(403);
    const admin = await User.create({
      role: 'admin',
      googleSub: 'rv-admin2',
      email: 'rv2@example.com',
      username: 'rv_admin2',
      avatarId: 'av03',
      ageConfirmedAt: new Date(),
    });
    const gif = await request
      .get('/api/v1/rewind/admin/media/giphy?q=coffee')
      .set(as(admin))
      .expect(200);
    expect(gif.body.data).toEqual({ configured: false, results: [] });
    setMediaFetch(() => ({
      query: {
        pages: [
          {
            title: 'File:Dalgona coffee.jpg',
            imageinfo: [
              {
                thumburl: 'https://upload.wikimedia.org/x.jpg',
                descriptionurl: 'https://commons.wikimedia.org/wiki/File:Dalgona_coffee.jpg',
                extmetadata: {
                  LicenseShortName: { value: 'CC BY-SA 4.0' },
                  Artist: { value: 'K' },
                },
              },
            ],
          },
          {
            title: 'File:Poster.jpg',
            imageinfo: [
              {
                thumburl: 'https://upload.wikimedia.org/y.jpg',
                extmetadata: { LicenseShortName: { value: 'Fair use' } },
              },
            ],
          },
        ],
      },
    }));
    const commons = await request
      .get('/api/v1/rewind/admin/media/commons?q=coffee')
      .set(as(admin))
      .expect(200);
    expect(commons.body.data.results.map((r) => r.title)).toEqual(['File:Dalgona coffee.jpg']);
  });
});
