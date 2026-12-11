import { describe, expect, it } from 'vitest';
import { autoReject, certainDuplicate, isPastDraft } from './autoReject.js';

const TODAY = '2026-12-11';
const match = (over = {}) => ({
  kind: 'event',
  status: 'published',
  title: 'Jazz Night at Piano Man',
  start: '20:00',
  similarity: 0.9,
  sameVenue: true,
  ...over,
});

describe('isPastDraft', () => {
  it('is a one-off dated before today, never today or later', () => {
    expect(isPastDraft({ date: '2026-12-10' }, TODAY)).toBe(true);
    expect(isPastDraft({ date: TODAY }, TODAY)).toBe(false);
    expect(isPastDraft({ date: '2026-12-12' }, TODAY)).toBe(false);
  });
  it('has no opinion without a date', () => {
    expect(isPastDraft({ date: '' }, TODAY)).toBe(false);
  });
  it('treats a weekly series as past only once its end date has passed', () => {
    const weekly = (until) => ({ date: '2026-11-01', recurrence: { weekdays: [2], until } });
    expect(isPastDraft(weekly('2026-12-01'), TODAY)).toBe(true);
    expect(isPastDraft(weekly(''), TODAY)).toBe(false);
    expect(isPastDraft(weekly('2026-12-20'), TODAY)).toBe(false);
  });
});

describe('certainDuplicate', () => {
  const mine = { start: '20:30' };
  it('needs the same venue, 70% alike, and starts within 90 minutes', () => {
    expect(certainDuplicate(mine, [match()])).toMatchObject({ title: 'Jazz Night at Piano Man' });
    expect(certainDuplicate(mine, [match({ similarity: 0.6 })])).toBeNull();
    expect(certainDuplicate(mine, [match({ sameVenue: false })])).toBeNull();
    expect(certainDuplicate(mine, [match({ start: '23:00' })])).toBeNull();
    expect(certainDuplicate(mine, [match({ start: '22:00' })])).not.toBeNull(); // exactly 90 min
  });
  it('is not certain when either side has no start time', () => {
    expect(certainDuplicate({ start: '' }, [match()])).toBeNull();
    expect(certainDuplicate(mine, [match({ start: '' })])).toBeNull();
  });
  it('ignores events that are not published, but not earlier open drafts', () => {
    expect(certainDuplicate(mine, [match({ status: 'draft' })])).toBeNull();
    expect(certainDuplicate(mine, [match({ kind: 'draft', status: 'ready' })])).not.toBeNull();
  });
});

describe('autoReject', () => {
  it('rejects the past first, then certain duplicates, else nothing', () => {
    expect(autoReject({ date: '2026-12-01', start: '20:00' }, [match()], TODAY).reason).toBe(
      'past',
    );
    const dup = autoReject({ date: TODAY, start: '20:00' }, [match()], TODAY);
    expect(dup.reason).toBe('duplicate');
    expect(dup.note).toContain('Jazz Night at Piano Man');
    expect(dup.note.length).toBeLessThanOrEqual(300);
    expect(
      autoReject({ date: TODAY, start: '20:00' }, [match({ similarity: 0.5 })], TODAY),
    ).toBeNull();
  });
});
