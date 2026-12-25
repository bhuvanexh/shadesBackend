import { describe, expect, it } from 'vitest';
import { DECOYS, PAIRS } from './bank.js';
import {
  interleave,
  pairQuestions,
  pairsFor,
  picksByKind,
  scoreOf,
  tasteQuestions,
  TASTE_MAX,
} from './build.js';

const seeded = (s) => () => {
  s = (s * 16807) % 2147483647;
  return s / 2147483647;
};
const shade = (lists) => ({
  lists: Object.fromEntries(
    Object.entries(lists).map(([id, [kind, titles]]) => [
      id,
      titles.map((title, i) => ({ rank: i + 1, item: { kind, title } })),
    ]),
  ),
});

describe('the friend quiz', () => {
  it('asks something even with one pick per wall', () => {
    const picks = picksByKind([
      shade({ songs: ['song', ['Kun Faya Kun']] }),
      shade({ films: ['film', ['Tumbbad']] }),
      shade({ books: ['book', ['1984']] }),
    ]);
    const qs = tasteQuestions('riya', picks, seeded(4));
    expect(qs).toHaveLength(3);
    for (const q of qs) expect(new Set(q.options).size).toBe(4);
    expect(qs.map((q) => q.options[q.answer]).sort()).toEqual(['1984', 'Kun Faya Kun', 'Tumbbad']);
  });

  it('never offers one of their own picks as a wrong decoy', () => {
    const films = ['INTERSTELLAR', 'whiplash', 'Dune', 'RRR', 'Queen'];
    for (let s = 1; s < 60; s += 1) {
      const qs = tasteQuestions('riya', { film: films }, seeded(s));
      const top = qs.find((q) => q.id === 'top-film');
      expect(top.options[top.answer]).toBe('INTERSTELLAR');
      expect(top.options.filter((o) => films.includes(o)).sort()).toEqual([
        'INTERSTELLAR',
        'whiplash',
      ]);
      const odd = qs.find((q) => q.id === 'odd-film');
      expect(films).not.toContain(odd.options[odd.answer]);
      expect(odd.options.filter((o) => films.includes(o))).toHaveLength(3);
      expect(odd.options).not.toContain('Interstellar');
    }
  });

  it('stops at the most questions', () => {
    const picks = Object.fromEntries(
      Object.keys(DECOYS).map((k) => [k, ['a', 'b', 'c', 'd', 'e'].map((x) => `${k} ${x}`)]),
    );
    expect(tasteQuestions('riya', picks, seeded(9))).toHaveLength(TASTE_MAX);
  });

  it('mixes in the either-ors and scores', () => {
    const [p, q] = pairsFor(seeded(2));
    const pairs = pairQuestions('riya', { [p.id]: 'b', [q.id]: 'a' });
    expect(pairs.map((x) => x.options[x.answer])).toEqual([p.b, q.a]);
    const taste = tasteQuestions('riya', { film: ['Tumbbad'] }, seeded(3));
    const all = interleave(taste, pairs);
    expect(all.map((x) => x.id)).toEqual(['top-film', pairs[0].id, pairs[1].id]);
    expect(
      scoreOf(
        all,
        all.map((x) => x.answer),
      ),
    ).toBe(3);
    expect(scoreOf(all, [])).toBe(0);
  });

  it('has enough decoys and no repeats', () => {
    for (const words of Object.values(DECOYS)) {
      const list = words.split('|');
      expect(new Set(list).size).toBe(list.length);
      expect(list.length).toBeGreaterThanOrEqual(12);
    }
    expect(new Set(PAIRS.map((x) => x.id)).size).toBe(PAIRS.length);
  });
});
