import { describe, expect, it } from 'vitest';
import supertest from 'supertest';

const { default: app } = await import('../src/app.js');
const { answersFor, todayNumber } = await import('../src/services/chaar/index.js');
const { useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const today = todayNumber();

describe('Chaar, the daily puzzle', () => {
  it('deals today’s sixteen tiles without an account, and without the answers', async () => {
    const res = await request.get('/api/v1/chaar/today').expect(200);
    const { n, tiles, nextAt } = res.body.data;
    expect(n).toBe(today);
    expect(tiles).toHaveLength(16);
    expect(new Date(nextAt).getTime()).toBeGreaterThan(Date.now());
    for (const g of answersFor(n)) expect(JSON.stringify(res.body)).not.toContain(g.title);
  });

  it('grades guesses and shows the answers of boards that are out', async () => {
    const [g] = answersFor(today);
    const guess = (words) => request.post(`/api/v1/chaar/${today}/guess`).send({ words });
    expect((await guess(g.words).expect(200)).body.data.group.title).toBe(g.title);
    await guess(g.words.slice(0, 3)).expect(400);
    await guess(['A', 'B', 'C', 'D']).expect(400);
    const all = await request.get(`/api/v1/chaar/${today}/answers`).expect(200);
    expect(all.body.data.groups).toHaveLength(4);
  });

  it('never serves a board before its day', async () => {
    const next = today + 1;
    await request.get(`/api/v1/chaar/${next}`).expect(404);
    await request.get(`/api/v1/chaar/${next}/answers`).expect(404);
    await request
      .post(`/api/v1/chaar/${next}/guess`)
      .send({ words: answersFor(next)[0].words })
      .expect(404);
    await request.get('/api/v1/chaar/0').expect(400);
  });
});
