import { describe, expect, it } from 'vitest';
import supertest from 'supertest';

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: UserShade } = await import('../src/models/UserShade.js');
const { default: CatalogItem } = await import('../src/models/CatalogItem.js');
const { default: BlockList } = await import('../src/models/BlockList.js');
const { default: Notification } = await import('../src/models/Notification.js');
const { default: TasteQuiz } = await import('../src/models/TasteQuiz.js');
const { default: TasteQuizPlay } = await import('../src/models/TasteQuizPlay.js');
const { default: PlanVote } = await import('../src/models/PlanVote.js');
const { default: Event } = await import('../src/models/Event.js');
const { default: EventType } = await import('../src/models/EventType.js');
const { deleteUserCompletely } = await import('../src/services/users/accountDeletion.js');
const { signToken } = await import('../src/utils/jwt.js');
const { useTestDb } = await import('./helpers.js');

// The links people send friends who have no account (Phase 55): the quiz and the group vote.
useTestDb();
const request = supertest(app);
const phone = (n) => ({ 'X-Shades-Device': `device-${String(n).padStart(12, '0')}` });
const as = (u) => ({ Authorization: `Bearer ${signToken({ id: String(u._id) })}` });

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `fl-${n}`,
    email: `fl${n}@example.com`,
    username: `friend_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    ...over,
  });
};
const withFilms = async (titles = ['Tumbbad', 'Queen', 'Masaan', 'Whiplash', 'Dune']) => {
  const user = await person();
  const items = await CatalogItem.create(
    titles.map((title, i) => ({
      kind: 'film',
      title,
      provider: 'tmdb',
      providerId: `${n}-${i}`,
      key: `tmdb:film:${n}-${i}`,
    })),
  );
  await UserShade.create({
    userId: user._id,
    shade: 'film',
    itemIds: items.map((i) => i._id),
    lists: { films: items.map((i, k) => ({ itemId: i._id, rank: k + 1 })) },
  });
  return user;
};
const makeQuiz = async (user) => {
  const mine = await request.get('/api/v1/quiz/mine').set(as(user)).expect(200);
  const pairs = Object.fromEntries(mine.body.data.pairs.map((p) => [p.id, 'a']));
  return (await request.post('/api/v1/quiz').set(as(user)).send({ pairs }).expect(200)).body.data;
};
const rightAnswers = async (code) =>
  (await TasteQuiz.findOne({ code })).questions.map((q) => q.answer);
const play = (code, name, answers, headers = phone(1)) =>
  request.post(`/api/v1/quiz/${code}/play`).set(headers).send({ name, answers });

describe('the friend quiz', () => {
  it('a friend with no account plays it once and sees the answers after, not before', async () => {
    const owner = await withFilms();
    const { code, total } = await makeQuiz(owner);
    expect(total).toBe(7); // #1 film, the odd one out, and five either-ors
    const before = (await request.get(`/api/v1/quiz/${code}`).set(phone(1)).expect(200)).body.data;
    expect(before.questions).toHaveLength(7);
    expect(before).toMatchObject({ you: null, board: [], isOwner: false });
    expect(JSON.stringify(before)).not.toContain('answer');

    const right = await rightAnswers(code);
    const res = (await play(code, '  Riya  ', right).expect(200)).body.data;
    expect(res.you).toMatchObject({ name: 'Riya', score: 7, right });
    expect(res.board).toEqual([{ name: 'Riya', score: 7, you: true }]);
    await play(code, 'Riya', right).expect(409);
    await play(
      code,
      'Kabir',
      right.map((a) => (a === 0 ? 1 : 0)),
      phone(2),
    ).expect(200);
    const after = (await request.get(`/api/v1/quiz/${code}`).set(phone(1)).expect(200)).body.data;
    expect(after.board.map((p) => p.name)).toEqual(['Riya', 'Kabir']);
    expect(after.plays).toBe(2);

    const pings = await Notification.find({ userId: owner._id, type: 'quiz_played' }).lean();
    expect(pings.map((p) => p.data.name).sort()).toEqual(['Kabir', 'Riya']);
  });

  it('refuses rude names, links, bad answers and the owner', async () => {
    const owner = await withFilms();
    const { code } = await makeQuiz(owner);
    const right = await rightAnswers(code);
    await play(code, 'fuck', right).expect(400);
    await play(code, '9876543210', right).expect(400);
    await play(code, 'my.site.com', right).expect(400);
    await play(code, 'x'.repeat(21), right).expect(400);
    await play(code, 'Riya', right.slice(1)).expect(400);
    await play(code, 'Riya', [3, 3, 3, 3, 3, 3, 3]).expect(400);
    await play(code, 'Me', right, { ...phone(3), ...as(owner) }).expect(400);
    await request
      .post(`/api/v1/quiz/${code}/play`)
      .send({ name: 'Riya', answers: right })
      .expect(400);
    expect(await TasteQuizPlay.countDocuments()).toBe(0);
  });

  it('the owner can take a name off, and a new quiz replaces the old one', async () => {
    const owner = await withFilms();
    const other = await withFilms();
    const { code } = await makeQuiz(owner);
    await play(code, 'Riya', await rightAnswers(code)).expect(200);
    const board = (await request.get('/api/v1/quiz/mine').set(as(owner)).expect(200)).body.data.quiz
      .board;
    const path = `/api/v1/quiz/mine/plays/${board[0].id}`;
    await request.delete(path).set(as(other)).expect(404);
    await request.delete(path).set(as(owner)).expect(200);
    expect(await TasteQuizPlay.countDocuments()).toBe(0);
    const next = await makeQuiz(owner);
    expect(next.code).not.toBe(code);
    await request.get(`/api/v1/quiz/${code}`).expect(404);
    await request.delete('/api/v1/quiz/mine').set(as(owner)).expect(200);
    await request.get(`/api/v1/quiz/${next.code}`).expect(404);
  });

  it('needs an account and one favourite to make', async () => {
    await request.get('/api/v1/quiz/mine').expect(401);
    const empty = await person();
    const mine = (await request.get('/api/v1/quiz/mine').set(as(empty)).expect(200)).body.data;
    expect(mine).toMatchObject({ picks: 0, quiz: null });
    const pairs = Object.fromEntries(mine.pairs.map((p) => [p.id, 'b']));
    await request.post('/api/v1/quiz').set(as(empty)).send({ pairs }).expect(400);
    const some = await withFilms(['Tumbbad']);
    await request
      .post('/api/v1/quiz')
      .set(as(some))
      .send({ pairs: { a: 'a', b: 'a', c: 'a', d: 'a', e: 'a' } })
      .expect(400);
  });

  it('is gone for people who blocked each other, for banned owners, and with the account', async () => {
    const owner = await withFilms();
    const blocked = await person();
    const { code } = await makeQuiz(owner);
    await play(code, 'Riya', await rightAnswers(code)).expect(200);
    await BlockList.create({ blockerId: owner._id, blockedId: blocked._id });
    await request.get(`/api/v1/quiz/${code}`).set(as(blocked)).expect(404);
    await User.updateOne({ _id: owner._id }, { isActive: false });
    await request.get(`/api/v1/quiz/${code}`).expect(404);
    await deleteUserCompletely(owner._id);
    expect(await TasteQuiz.countDocuments()).toBe(0);
    expect(await TasteQuizPlay.countDocuments()).toBe(0);
  });
});

describe('the group vote', () => {
  const HOUR = 60 * 60 * 1000;
  const plans = async (count, startsIn = 24) => {
    const type = await EventType.create({ name: 'Music', slug: 'music', emoji: '🎸' });
    return Event.create(
      Array.from({ length: count }, (_, i) => ({
        title: `Plan ${i + 1}`,
        type: type._id,
        startsAt: new Date(Date.now() + (startsIn + i) * HOUR),
        endsAt: new Date(Date.now() + (startsIn + i + 2) * HOUR),
        venueName: 'Depot48',
        area: 'Hauz Khas',
        location: { type: 'Point', coordinates: [77.1947, 28.5535] },
        status: 'published',
      })),
    );
  };
  const start = (events, headers = phone(1)) =>
    request
      .post('/api/v1/votes')
      .set(headers)
      .send({ events: events.map((e) => String(e._id)) });
  const vote = (code, name, choice, who) =>
    request.post(`/api/v1/votes/${code}/vote`).set(phone(who)).send({ name, choice });

  it('a group votes without accounts, one vote per phone, and can change its mind', async () => {
    const { code } = (await start(await plans(3)).expect(200)).body.data;
    await vote(code, 'Riya', 0, 1).expect(200);
    await vote(code, 'Kabir', 1, 2).expect(200);
    let now = (await request.get(`/api/v1/votes/${code}`).set(phone(1)).expect(200)).body.data;
    expect(now).toMatchObject({ voters: 2, leader: null, you: { name: 'Riya', choice: 0 } });
    now = (await vote(code, 'Riya', 1, 1).expect(200)).body.data;
    expect(now).toMatchObject({ voters: 2, leader: 1 });
    expect(now.options[1].names).toEqual(['Riya', 'Kabir']);
    expect(JSON.stringify(now)).not.toContain('deviceHash');
    const saved = await PlanVote.findOne({ code }).lean();
    expect(saved.expiresAt.getTime()).toBeGreaterThan(Date.now() + 3 * 24 * HOUR);
  });

  it('two taps at once from one phone are still one vote', async () => {
    const { code } = (await start(await plans(2)).expect(200)).body.data;
    await Promise.all([0, 1, 0, 1].map((c) => vote(code, 'Riya', c, 1)));
    expect((await PlanVote.findOne({ code }).lean()).voters).toHaveLength(1);
  });

  it('refuses plans that started, aren’t published or are the only one', async () => {
    const [a, b] = await plans(2, -1);
    await start([a, b]).expect(400);
    await start([b]).expect(400);
    await Event.updateMany({}, { status: 'draft', startsAt: new Date(Date.now() + HOUR) });
    await start([a, b]).expect(404);
  });

  it('refuses rude names and choices that aren’t there, and marks a cancelled plan', async () => {
    const [a, b] = await plans(2);
    const { code } = (await start([a, b]).expect(200)).body.data;
    await vote(code, 'fuck', 0, 1).expect(400);
    await vote(code, 'Riya', 2, 1).expect(400);
    await Event.updateOne({ _id: a._id }, { status: 'cancelled' });
    const now = (await request.get(`/api/v1/votes/${code}`).expect(200)).body.data;
    expect(now.options.map((o) => o.off)).toEqual([true, false]);
    await request.get('/api/v1/votes/zzzzzzzzz').expect(404);
  });

  it('unfurls in a chat with the plans on it, and no voter’s name', async () => {
    const [a, b] = await plans(2);
    const { code } = (await start([a, b]).expect(200)).body.data;
    await vote(code, 'Riya', 0, 1).expect(200);
    const page = (await request.get(`/v/${code}`).expect(200)).text;
    expect(page).toContain('content="Where are we going?"');
    expect(page).toContain(`${a.title} or ${b.title}`);
    expect(page).toContain(`/api/v1/cards/og/v/${code}.png`);
    expect(page).not.toContain('Riya');
    const image = await request.get(`/api/v1/cards/og/v/${code}.png`).expect(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect((await request.get('/v/zzzzzzzzz').expect(200)).text).toContain('Shades · Delhi NCR');
  });
});

describe('link previews for the quiz and Chaar', () => {
  it('the quiz names its owner and gives nothing else away', async () => {
    const owner = await withFilms();
    const { code } = await makeQuiz(owner);
    const page = (await request.get(`/q/${code}`).expect(200)).text;
    expect(page).toContain(`How well do you know @${owner.username}?`);
    expect(page).toContain(`/api/v1/cards/og/q/${code}.jpg`);
    expect(page).not.toMatch(/Tumbbad|Masaan/);
    const image = await request.get(`/api/v1/cards/og/q/${code}.jpg`).expect(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    await User.updateOne({ _id: owner._id }, { isActive: false });
    expect((await request.get(`/q/${code}`).expect(200)).text).not.toContain(owner.username);
  });

  it('Chaar shows today’s board, and never one that isn’t out', async () => {
    const today = (await request.get('/api/v1/chaar/today').expect(200)).body.data.n;
    for (const path of ['/chaar', `/chaar/${today}`, `/chaar/${today + 1}`, '/chaar/x'])
      expect((await request.get(path).expect(200)).text).toContain(
        `/api/v1/cards/og/chaar/${today}.png`,
      );
    const now = await request.get(`/api/v1/cards/og/chaar/${today}.png`).expect(200);
    const early = await request.get(`/api/v1/cards/og/chaar/${today + 1}.png`).expect(200);
    expect(early.body.equals(now.body)).toBe(true);
  });
});
