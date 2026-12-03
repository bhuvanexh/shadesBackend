import { describe, expect, it } from 'vitest';
import { matchType, normalizeEvent, text, timeOf } from './normalize.js';

const now = new Date('2026-12-03T12:00:00+05:30');
const postedAt = new Date('2026-12-02T18:00:00+05:30');
const types = [
  { _id: 't-games', name: 'Games', slug: 'games' },
  { _id: 't-trivia', name: 'Trivia', slug: 'trivia' },
  { _id: 't-books', name: 'Book club', slug: 'book-club' },
];
const ctx = { now, postedAt, types, permalink: 'https://www.instagram.com/p/ABC123/' };

const chess = {
  kind: 'announcement',
  title: 'Chess Social',
  summary: 'An afternoon of chess and beers.',
  type: 'games',
  date: '2026-12-06',
  start_time: '15:00',
  end_time: null,
  repeat: 'once',
  venue_name: 'Flow Brew & Dine',
  address: 'Some street the AI made up',
  area: 'Saket',
  city: 'Delhi',
  price_text: 'Free',
  how_to_join: 'comment CHESS',
  missing: ['end_time', 'price'],
  confidence: { date: 1, venue: 0.95 },
  evidence: 'caption',
};

describe('normalizeEvent', () => {
  it('turns a complete announcement into a ready draft', () => {
    const { fields, meta, status } = normalizeEvent(chess, ctx);
    expect(status).toBe('ready');
    expect(fields).toMatchObject({
      title: 'Chess Social',
      type: 't-games',
      date: '2026-12-06',
      start: '15:00',
      end: null,
      venueName: 'Flow Brew & Dine',
      area: 'Saket',
      recurrence: null,
      sourceUrl: 'https://www.instagram.com/p/ABC123/',
    });
    expect(fields.price).toEqual({ kind: 'free', amountInr: null, note: '' });
    expect(meta.howToJoin).toBe('comment CHESS');
    expect(meta.missing).not.toContain('date');
  });

  it('never puts the AI address into the event; it stays as reference', () => {
    const { fields, meta } = normalizeEvent(chess, ctx);
    expect(fields.address).toBe('');
    expect(meta.read.address).toBe('Some street the AI made up');
  });

  it('treats a 00:00 start as no time (a placeholder) and marks the draft incomplete', () => {
    const { fields, status, meta } = normalizeEvent(
      { ...chess, start_time: '00:00', end_time: '23:59' },
      ctx,
    );
    expect(fields.start).toBeNull();
    expect(fields.end).toBeNull();
    expect(status).toBe('incomplete');
    expect(meta.missing).toContain('start');
    expect(meta.warnings.join(' ')).toMatch(/midnight/);
  });

  it('flags past dates, dates before the post and far-off years', () => {
    expect(normalizeEvent({ ...chess, date: '2026-11-20' }, ctx).meta.warnings.join(' ')).toMatch(
      /before the post.*already passed/,
    );
    expect(normalizeEvent({ ...chess, date: '2026-11-20' }, ctx).status).toBe('incomplete');
    const far = normalizeEvent({ ...chess, date: '2027-12-06' }, ctx);
    expect(far.meta.warnings.join(' ')).toMatch(/check the year/);
    expect(far.meta.unsure).toContain('date');
  });

  it('drops unreadable dates and times', () => {
    const { fields, meta } = normalizeEvent({ ...chess, date: '6th Dec', start_time: '5 PM' }, ctx);
    expect(fields.date).toBeNull();
    expect(fields.start).toBeNull();
    expect(meta.missing).toEqual(expect.arrayContaining(['date', 'start']));
  });

  it('maps repeats onto our weekly model', () => {
    const weekly = normalizeEvent({ ...chess, repeat: 'weekly', until: '2027-03-01' }, ctx);
    expect(weekly.fields.recurrence).toEqual({ weekdays: [0], until: '2027-03-01' }); // 6 Dec is a Sunday
    expect(normalizeEvent({ ...chess, repeat: 'weekdays' }, ctx).fields.recurrence.weekdays).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(normalizeEvent({ ...chess, repeat: 'daily' }, ctx).fields.recurrence.weekdays).toHaveLength(7);
    const noDate = normalizeEvent({ ...chess, repeat: 'weekly', date: null }, ctx);
    expect(noDate.fields.recurrence).toBeNull();
  });

  it('starts a series whose first date has passed from its next date', () => {
    // "Every Sunday from 15 November", read on Thursday 3 December → Sunday 6 December
    const series = normalizeEvent({ ...chess, repeat: 'weekly', date: '2026-11-15' }, ctx);
    expect(series.fields.date).toBe('2026-12-06');
    expect(series.fields.recurrence.weekdays).toEqual([0]);
    expect(series.status).toBe('ready');
    expect(series.meta.warnings.join(' ')).toMatch(/starts from 2026-12-06/);
    // An ended series stays in the past.
    const ended = normalizeEvent({ ...chess, repeat: 'weekly', date: '2026-11-01', until: '2026-11-29' }, ctx);
    expect(ended.status).toBe('incomplete');
  });

  it('keeps teasers incomplete, with the teaser details in meta', () => {
    const { status, meta, fields } = normalizeEvent(
      {
        kind: 'teaser',
        title: 'Fake Wedding',
        date: null,
        start_time: null,
        venue_name: null,
        how_to_join: 'Comment WEDDING',
        teaser_note: 'Details by DM',
        missing: ['date', 'venue_name'],
        confidence: { date: 0, venue: 0 },
      },
      ctx,
    );
    expect(status).toBe('incomplete');
    expect(meta.kind).toBe('teaser');
    expect(meta.teaserNote).toBe('Details by DM');
    expect(fields.description).toBe('');
  });

  it('marks low confidence as unsure and catches words the filter refuses', () => {
    const low = normalizeEvent({ ...chess, confidence: { date: 0.4, venue: 0.5 } }, ctx);
    expect(low.meta.unsure).toEqual(expect.arrayContaining(['date', 'venue']));
    const rude = normalizeEvent({ ...chess, title: 'Fuck yeah chess' }, ctx);
    expect(rude.meta.warnings.join(' ')).toMatch(/word filter/);
  });

  it('prefers a written booking link over the post link', () => {
    expect(
      normalizeEvent({ ...chess, booking_url: 'https://insider.in/chess' }, ctx).fields.sourceUrl,
    ).toBe('https://insider.in/chess');
    expect(normalizeEvent({ ...chess, booking_url: 'link in bio' }, ctx).fields.sourceUrl).toBe(
      ctx.permalink,
    );
  });

  it('reads paid prices', () => {
    expect(normalizeEvent({ ...chess, price_text: '₹499' }, ctx).fields.price).toMatchObject({
      kind: 'paid',
      amountInr: 499,
    });
    expect(normalizeEvent({ ...chess, price_text: '₹1,500 per couple' }, ctx).fields.price).toMatchObject({
      kind: 'paid',
      note: '₹1,500 per couple',
    });
  });
});

describe('helpers', () => {
  it('text() drops null-like words and trims', () => {
    expect(text('  null ')).toBe('');
    expect(text('N/A')).toBe('');
    expect(text(' Saket\n Delhi ', 50)).toBe('Saket Delhi');
    expect(text({ a: 1 })).toBe('');
  });
  it('timeOf() accepts H:MM and HH.MM only', () => {
    expect(timeOf('9:30')).toBe('09:30');
    expect(timeOf('17.00')).toBe('17:00');
    expect(timeOf('25:00')).toBeNull();
    expect(timeOf('5 PM')).toBeNull();
  });
  it('matchType() finds ours by name, slug or containment', () => {
    expect(matchType('Trivia', types)._id).toBe('t-trivia');
    expect(matchType('book-club', types)._id).toBe('t-books');
    expect(matchType('board games', types)._id).toBe('t-games');
    expect(matchType('cooking', types)).toBeNull();
  });
});
