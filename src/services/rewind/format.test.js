import { describe, expect, it } from 'vitest';
import { checkPricesFile, checkYearFile } from './format.js';

const card = (over = {}) => ({
  id: '2008-iphone-3g-india',
  type: 'launch',
  tone: 'positive',
  scope: 'india',
  title: 'The iPhone reaches India',
  line: 'It arrives in August. Almost nobody can afford it.',
  detail: '',
  date: '2008-08',
  item: null,
  sources: [{ title: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/IPhone_3G' }],
  confidence: 'high',
  reviewer_note: '',
  ...over,
});
const year = (cards) => ({ year: 2008, cards });

describe('checkYearFile', () => {
  it('accepts a good file and warns about thin years', () => {
    const r = checkYearFile(year([card()]));
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual(
      expect.arrayContaining(['1 cards (10–14 expected)', 'no negative card this year']),
    );
  });

  it('rejects long lines, missing sources and unknown types', () => {
    const r = checkYearFile(year([card({ line: 'x'.repeat(141), sources: [], type: 'gossip' })]));
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/line/);
    expect(r.errors.join(' ')).toMatch(/sources/);
    expect(r.errors.join(' ')).toMatch(/type/);
  });

  it('checks ids and dates against the year', () => {
    const r = checkYearFile(
      year([
        card({ id: '2009-wrong-year' }),
        card({ id: '2008-a', date: '2007-05' }),
        card({ id: '2008-a', date: null }),
      ]),
    );
    expect(r.errors).toEqual([
      'card 2009-wrong-year: id must start with "2008-"',
      'card 2008-a: date 2007-05 is not in 2008',
      'card 2008-a: duplicate id',
    ]);
  });

  it('warns when a film card has no item', () => {
    const r = checkYearFile(year([card({ id: '2008-ghajini', type: 'film' })]));
    expect(r.warnings.join(' ')).toMatch(/without an item/);
  });

  it('rejects made-up URL schemes', () => {
    const r = checkYearFile(
      year([card({ sources: [{ title: 'x', url: 'javascript:alert(1)' }] })]),
    );
    expect(r.ok).toBe(false);
  });
});

describe('checkPricesFile', () => {
  const point = (y, value = 50) => ({
    year: y,
    value,
    as_of: `${y}-07-01`,
    source: { title: 'PPAC', url: 'https://ppac.gov.in' },
    confidence: 'high',
  });

  it('accepts series and lists missing years', () => {
    const r = checkPricesFile({ series: { usd_inr: { points: [point(1995), point(1996)] } } });
    expect(r.ok).toBe(true);
    expect(r.warnings[0]).toMatch(/^usd_inr: no value for 1997/);
  });

  it('rejects duplicate years and unknown series', () => {
    expect(
      checkPricesFile({ series: { usd_inr: { points: [point(1995), point(1995)] } } }).errors,
    ).toEqual(['usd_inr: duplicate years 1995']);
    expect(checkPricesFile({ series: { bitcoin: { points: [] } } }).ok).toBe(false);
  });
});

describe('Phase 53 flagship Era Tape JSON files', () => {
  it('validates all four flagship year files (1998, 2008, 2016, 2020) and pilot visuals cleanly', async () => {
    const { readFileSync } = await import('node:fs');
    const { checkParams, visualsFileSchema } = await import('./visuals.js');
    const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));

    const cardIds = new Set();
    for (const y of [1998, 2008, 2016, 2020]) {
      const raw = read(`../../../data/rewind/rewind-${y}.json`);
      const check = checkYearFile(raw);
      expect(check.errors, `Errors in ${y}: ${check.errors.join('; ')}`).toEqual([]);
      expect(check.ok).toBe(true);
      expect(raw.cards.length).toBeGreaterThanOrEqual(10);
      raw.cards.forEach((c) => cardIds.add(c.id));
    }

    const visuals = read('../../../data/rewind/visuals/pilot.json');
    const { error } = visualsFileSchema.validate(visuals);
    expect(error).toBeUndefined();
    for (const v of visuals.cards) {
      expect(cardIds.has(v.id), `Visual ${v.id} matches a card`).toBe(true);
      const p = checkParams(v.template, v.params);
      expect(p.ok, p.error).toBe(true);
    }
  });
});
