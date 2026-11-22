import { describe, expect, it } from 'vitest';
import {
  computeMatch,
  cornerSimilarity,
  idf,
  rankWeight,
  rarity,
  scoreShade,
  setSimilarity,
} from './score.js';

// Calibration fixtures (spec §6.2): a Delhi of 60 people per shade, with popular, mid and rare
// items in a few genre "corners".
const N = 60;
const items = new Map();
let seq = 0;
const add = (
  title,
  {
    kind = 'album',
    n = 10,
    tags = [],
    year = 2015,
    language = 'en',
    key,
    creatorIds = [],
    creatorNames = [],
  } = {},
) => {
  seq += 1;
  const id = `i${seq}`;
  items.set(id, {
    title,
    kind,
    userCount: n,
    tags,
    genres: [],
    year,
    language,
    key: key || `k:${id}`,
    creatorIds,
    creatorNames,
  });
  return id;
};
const list = (...ids) => ids.map((itemId, i) => ({ itemId, rank: i + 1 }));
const pct = (a, b, pop = N) => Math.round(100 * scoreShade(a, b, items, pop).score);

// Indie / dream-pop corner
const SHOEGAZE = ['dream pop', 'shoegaze', 'indie'];
const indie = [
  add('Loveless', { n: 9, tags: SHOEGAZE, year: 1991 }),
  add('Souvlaki', { n: 4, tags: SHOEGAZE, year: 1993 }),
  add('Heaven or Las Vegas', { n: 12, tags: ['dream pop', 'ethereal'], year: 1990 }),
  add('Bloom', { n: 15, tags: ['dream pop', 'indie'], year: 2012 }),
  add('Turn on the Bright Lights', { n: 11, tags: ['indie', 'post-punk'], year: 2002 }),
  add('Nowhere', { n: 6, tags: ['shoegaze', 'dream pop'], year: 1990 }),
  add('Disintegration', { n: 14, tags: ['dream pop', 'post-punk'], year: 1989 }),
  add('Isn’t Anything', { n: 5, tags: ['shoegaze', 'noise pop'], year: 1988 }),
];
// Hip-hop corner
const hiphop = [
  add('good kid, m.A.A.d city', { n: 25, tags: ['hip hop', 'west coast'], year: 2012 }),
  add('Madvillainy', { n: 8, tags: ['hip hop', 'abstract'], year: 2004 }),
  add('Illmatic', { n: 18, tags: ['hip hop', 'east coast'], year: 1994 }),
  add('Mere Gully Mein', { n: 20, tags: ['desi hip hop'], year: 2019, language: 'hi' }),
  add('To Pimp a Butterfly', { n: 22, tags: ['hip hop', 'jazz rap'], year: 2015 }),
];
// Bollywood corner
const filmi = [
  add('Dil Se', { n: 16, tags: ['filmi', 'bollywood'], year: 1998, language: 'hi' }),
  add('Rockstar', { n: 19, tags: ['filmi', 'bollywood', 'rock'], year: 2011, language: 'hi' }),
  add('Lootera', { n: 7, tags: ['filmi', 'bollywood'], year: 2013, language: 'hi' }),
  add('Guide', { n: 5, tags: ['filmi', 'classic'], year: 1965, language: 'hi' }),
  add('Taal', { n: 13, tags: ['filmi', 'bollywood'], year: 1999, language: 'hi' }),
];
const rareGem = add('A Tiny Rare Record', { n: 2, tags: ['field recordings'], year: 1978 });
const rare3 = add('Another Rare Record', { n: 3, tags: ['ambient'], year: 1982 });
const popular = add('A Record Everyone Lists', { n: 40, tags: ['pop'], year: 2020 });

describe('calibration targets (spec §6.2)', () => {
  it('identical lists → 100', () => {
    const a = list(...indie.slice(0, 5));
    expect(pct(a, list(...indie.slice(0, 5)))).toBe(100);
  });

  it('one shared RARE item (2 or 3 of 60 people) → at least 50', () => {
    expect(
      pct(list(rareGem, ...hiphop.slice(0, 4)), list(rareGem, ...filmi.slice(0, 4))),
    ).toBeGreaterThanOrEqual(50);
    expect(
      pct(list(rare3, ...hiphop.slice(0, 4)), list(rare3, ...filmi.slice(0, 4))),
    ).toBeGreaterThanOrEqual(50);
  });

  it('no shared items but a similar corner → 10–35', () => {
    const score = pct(list(...indie.slice(0, 4)), list(...indie.slice(4, 8)));
    expect(score).toBeGreaterThanOrEqual(10);
    expect(score).toBeLessThanOrEqual(35);
  });

  it('nothing in common → under 10', () => {
    expect(pct(list(...hiphop.slice(0, 4)), list(...filmi.slice(0, 4)))).toBeLessThan(10);
    expect(pct(list(...indie.slice(0, 5)), list(...filmi))).toBeLessThan(10);
  });
});

describe('signal behaviour', () => {
  it('a shared rare item beats a shared popular one', () => {
    const rareScore = pct(
      list(rareGem, ...hiphop.slice(0, 4)),
      list(rareGem, ...filmi.slice(0, 4)),
    );
    const popScore = pct(list(popular, ...hiphop.slice(0, 4)), list(popular, ...filmi.slice(0, 4)));
    expect(rareScore).toBeGreaterThan(popScore + 20);
    expect(popScore).toBeLessThan(35);
  });

  it('more shared items → higher', () => {
    const one = pct(list(indie[0], ...hiphop.slice(0, 4)), list(indie[0], ...filmi.slice(0, 4)));
    const three = pct(
      list(indie[0], indie[1], indie[2], ...hiphop.slice(0, 2)),
      list(indie[0], indie[1], indie[2], ...filmi.slice(0, 2)),
    );
    expect(three).toBeGreaterThan(one);
  });

  it('is rank-aware: sharing your #1 counts a bit more than sharing your #5', () => {
    const top = scoreShade(
      list(indie[3], ...hiphop.slice(0, 4)),
      list(indie[3], ...filmi.slice(0, 4)),
      items,
      N,
    );
    const bottom = scoreShade(
      list(...hiphop.slice(0, 4), indie[3]),
      list(...filmi.slice(0, 4), indie[3]),
      items,
      N,
    );
    expect(top.shared[0].weight).toBeGreaterThan(bottom.shared[0].weight);
    expect(rankWeight(1)).toBe(1.25);
    expect(rankWeight(5)).toBe(1);
  });

  it('is symmetric', () => {
    const a = list(indie[0], hiphop[1], filmi[2]);
    const b = list(indie[0], indie[3], filmi[4]);
    expect(pct(a, b)).toBe(pct(b, a));
  });

  it('a shared creator (artist ↔ their album) lands between a corner match and a shared item', () => {
    const artistKey = 'musicbrainz:artist:mbv';
    const artist = add('My Bloody Valentine', {
      kind: 'artist',
      n: 6,
      key: artistKey,
      tags: ['shoegaze'],
      year: 1988,
    });
    const album = add('m b v', {
      n: 3,
      tags: ['shoegaze'],
      year: 2013,
      creatorIds: [artistKey],
      creatorNames: ['My Bloody Valentine'],
    });
    const r = scoreShade(
      list(artist, ...hiphop.slice(0, 3)),
      list(album, ...filmi.slice(0, 3)),
      items,
      N,
    );
    expect(r.creators[0].name).toBe('My Bloody Valentine');
    const creatorScore = Math.round(100 * r.score);
    expect(creatorScore).toBeGreaterThanOrEqual(15);
    expect(creatorScore).toBeLessThan(
      pct(list(artist, ...hiphop.slice(0, 3)), list(artist, ...filmi.slice(0, 3))),
    );
  });

  it('a shared album is not counted again as a shared artist', () => {
    const key = 'musicbrainz:artist:x';
    const alb = add('Same Album', { n: 5, creatorIds: [key], creatorNames: ['X'] });
    const r = scoreShade(list(alb), list(alb), items, N);
    expect(r.creators).toHaveLength(0);
    expect(r.shared).toHaveLength(1);
  });
});

describe('reasons and output (spec §6.2)', () => {
  const population = { music: N, film: N, books: N };

  it('reasons are sentences, strongest first, with the "Only N people" clause only when N ≤ 10', () => {
    const m = computeMatch({
      shadesA: { music: list(rareGem, popular, ...hiphop.slice(0, 2)) },
      shadesB: { music: list(rareGem, popular, ...filmi.slice(0, 2)) },
      items,
      population,
    });
    expect(m.reasons[0]).toBe(
      'You both put *A Tiny Rare Record* in your top 5. Only 2 people in Delhi did.',
    );
    expect(m.reasons[1]).toBe('You both put *A Record Everyone Lists* in your top 5.');
    expect(m.shared.map((s) => s.title)).toEqual(['A Tiny Rare Record', 'A Record Everyone Lists']);
  });

  it('leaves the "Only N" clause out while the shade has fewer than 30 people', () => {
    const m = computeMatch({
      shadesA: { music: list(rareGem) },
      shadesB: { music: list(rareGem) },
      items,
      population: { music: 20 },
    });
    expect(m.reasons[0]).toBe('You both put *A Tiny Rare Record* in your top 5.');
  });

  it('describes a shared corner when no items are shared', () => {
    const m = computeMatch({
      shadesA: { music: list(...indie.slice(0, 4)) },
      shadesB: { music: list(...indie.slice(4, 8)) },
      items,
      population,
    });
    expect(m.reasons[0]).toMatch(
      /^Different picks, same corner: (dream pop|shoegaze|indie|post-punk) and /,
    );
  });

  it('averages over the shades both have filled; no common shade → 0', () => {
    const m = computeMatch({
      shadesA: { music: list(...indie.slice(0, 5)), film: list(filmi[0]) },
      shadesB: { music: list(...indie.slice(0, 5)), books: list(filmi[1]) },
      items,
      population,
    });
    expect(m.perShade).toEqual({ music: 100 });
    expect(m.percent).toBe(100);
    const none = computeMatch({
      shadesA: { film: list(filmi[0]) },
      shadesB: { books: list(filmi[1]) },
      items,
      population,
    });
    expect(none).toEqual({ percent: 0, perShade: {}, reasons: [], shared: [] });
  });
});

describe('building blocks', () => {
  it('idf follows spec §6.1', () => {
    expect(idf(60, 2)).toBeCloseTo(Math.log(61 / 3) + 1);
    expect(idf(60, 60)).toBeCloseTo(1);
  });
  it('rarity is 1 for the rarest, 0 for everyone', () => {
    expect(rarity(60, 2)).toBeGreaterThan(0.8);
    expect(rarity(60, 60)).toBe(0);
    expect(rarity(1, 1)).toBe(0);
  });
  it('set similarity forgives a shorter list', () => {
    expect(setSimilarity(new Set(['a']), new Set(['a', 'b', 'c']))).toBeCloseTo(
      0.5 * (1 / 3) + 0.5,
    );
    expect(setSimilarity(new Set(), new Set(['a']))).toBe(0);
  });
  it('era and language alone are not a corner', () => {
    const a = { tags: new Map(), decades: new Set([2010]), languages: new Set(['en']) };
    expect(cornerSimilarity(a, a)).toBe(0);
  });
});
