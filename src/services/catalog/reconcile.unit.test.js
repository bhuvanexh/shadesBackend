import { describe, expect, it } from 'vitest';
import { decide, dueForCheck, DISMISSED_ATTEMPTS } from './reconcile.js';

const c = (title, artists = [], popularity = 0, id = title) => ({
  itemId: id,
  hit: null,
  title,
  cleanTitle: title.toLowerCase(),
  artists: artists.map((a) => a.toLowerCase()),
  popularity,
});

describe('reconcile decision (spec §5.5)', () => {
  it('merges a song typed with its artist when exactly one item matches both', () => {
    const d = decide('song', 'Kasoor - Prateek Kuhad', [
      c('Kasoor', ['Prateek Kuhad'], 3000, 'a'),
      c('Kasoor', ['Someone Else'], 9000, 'b'),
    ]);
    expect(d).toMatchObject({ action: 'merge', reason: 'exact' });
    expect(d.target.itemId).toBe('a');
  });

  it('sends a typed artist to review when the title matches but the artist does not', () => {
    const d = decide('song', 'Kasoor - Arijit Singh', [c('Kasoor', ['Prateek Kuhad'], 3000)]);
    expect(d.action).toBe('review');
    expect(d.candidates[0].reason).toBe('title');
  });

  it('merges an artist on a single exact name, from the local check alone', () => {
    expect(decide('artist', 'the local train', [c('Local Train', [], 1023)]).action).toBe('merge');
  });

  it('never merges a title-only match nobody listens to or picked (a search is a sample)', () => {
    const obscure = [c('Yesterday', ['Stone Mountain Boys'], 0)];
    expect(decide('song', 'Yesterday', obscure, { liveChecked: true }).action).toBe('review');
    expect(decide('artist', 'agam', [c('Agam', [], 40)]).action).toBe('review');
    const picked = [{ ...c('Agam', [], 0), userCount: 2 }];
    expect(decide('artist', 'agam', picked).action).toBe('merge');
    // With the artist typed, the artist pins it down: no floor.
    expect(
      decide('song', 'Kasoor - Prateek Kuhad', [c('Kasoor', ['Prateek Kuhad'], 0)]).action,
    ).toBe('merge');
  });

  it('holds a song typed without artist until MusicBrainz was checked too', () => {
    const one = [c('Yesterday', ['The Beatles'], 100000)];
    expect(decide('song', 'Yesterday', one).action).toBe('review');
    expect(decide('song', 'Yesterday', one, { liveChecked: true }).action).toBe('merge');
  });

  it('merges among same-title songs only when one has 10× the listeners of the next', () => {
    const dominant = [
      c('Yesterday', ['The Beatles'], 100000, 'a'),
      c('Yesterday', ['X'], 9000, 'b'),
    ];
    const d = decide('song', 'yesterday', dominant, { liveChecked: true });
    expect(d.action).toBe('merge');
    expect(d.target.itemId).toBe('a');

    const close = [c('Yesterday', ['The Beatles'], 100000, 'a'), c('Yesterday', ['X'], 20000, 'b')];
    const r = decide('song', 'yesterday', close, { liveChecked: true });
    expect(r.action).toBe('review');
    expect(r.candidates.map((x) => x.itemId)).toEqual(['a', 'b']);
  });

  it('reads "Stand by Me" as a whole title when no artist "Me" exists', () => {
    const d = decide('song', 'Stand by Me', [c('Stand by Me', ['Ben E. King'], 50000)], {
      liveChecked: true,
    });
    expect(d.action).toBe('merge');
  });

  it('lists near spellings for review, and nothing when nothing is close', () => {
    const d = decide('artist', 'radiohed', [c('Radiohead', [], 300000), c('Coldplay', [], 1)], {
      liveChecked: true,
    });
    expect(d.action).toBe('review');
    expect(d.candidates.map((x) => [x.title, x.reason])).toEqual([['Radiohead', 'close']]);
    expect(decide('artist', 'zzz top band', [c('Coldplay')]).action).toBe('none');
  });
});

describe('re-check schedule', () => {
  const day = 24 * 3600 * 1000;
  const at = (daysAgo, attempts) => ({
    reconcile: { checkedAt: new Date(Date.now() - daysAgo * day), attempts },
  });
  it('checks new typed items, then after 1, 3, 7 and 30 days, never after a dismissal', () => {
    expect(dueForCheck({ reconcile: { checkedAt: null, attempts: 0 } })).toBe(true);
    expect(dueForCheck(at(0.5, 1))).toBe(false);
    expect(dueForCheck(at(1.1, 1))).toBe(true);
    expect(dueForCheck(at(2, 2))).toBe(false);
    expect(dueForCheck(at(3.1, 2))).toBe(true);
    expect(dueForCheck(at(8, 3))).toBe(true);
    expect(dueForCheck(at(20, 4))).toBe(false);
    expect(dueForCheck(at(31, 4))).toBe(true);
    expect(dueForCheck(at(400, DISMISSED_ATTEMPTS))).toBe(false);
  });
});
