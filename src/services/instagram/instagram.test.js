import { describe, expect, it } from 'vitest';
import { toPosts } from './client.js';
import { pickPosts } from './watch.js';

const m = (code, day, extra = {}) => ({
  id: `id-${code}`,
  caption: `post ${code}`,
  media_type: 'IMAGE',
  media_url: `https://cdn.example/${code}.jpg`,
  permalink: `https://www.instagram.com/p/${code}/`,
  timestamp: `2026-${day}T10:00:00+0000`,
  ...extra,
});

describe('toPosts', () => {
  it('reads shortcodes, carousels and images', () => {
    const [carousel, video] = toPosts([
      m('CAR001', '12-02', {
        media_type: 'CAROUSEL_ALBUM',
        media_url: undefined,
        children: {
          data: [
            { media_type: 'IMAGE', media_url: 'a.jpg' },
            { media_type: 'VIDEO', media_url: 'b.mp4' },
          ],
        },
      }),
      m('VID001', '12-01', { media_type: 'VIDEO', media_url: undefined }),
    ]);
    expect(carousel).toMatchObject({
      shortcode: 'CAR001',
      media: [
        { url: 'a.jpg', kind: 'IMAGE' },
        { url: 'b.mp4', kind: 'VIDEO' },
      ],
    });
    expect(video.media).toEqual([]);
  });

  it('keeps the API’s order and marks nothing as pinned (Meta has no such field)', () => {
    const posts = toPosts([m('OLD001', '06-01'), m('NEW001', '12-02')]);
    expect(posts.map((p) => p.shortcode)).toEqual(['OLD001', 'NEW001']);
    expect(posts.every((p) => !('pinned' in p))).toBe(true);
  });
});

describe('pickPosts', () => {
  const now = new Date('2026-12-03T12:00:00+05:30');
  const posts = toPosts([
    m('PIN001', '06-01'),
    ...Array.from({ length: 12 }, (_, i) =>
      m(`NEW0${String(i).padStart(2, '0')}`, `11-${String(30 - i).padStart(2, '0')}`),
    ),
  ]);
  it('a scan reads the latest 5', () => {
    const picked = pickPosts(posts, 'scan', now);
    expect(picked.map((p) => p.shortcode)).toEqual([
      'PIN001',
      'NEW000',
      'NEW001',
      'NEW002',
      'NEW003',
    ]);
  });
  it('a scheduled check reads up to 10 recent posts and skips old ones', () => {
    const picked = pickPosts(posts, 'scheduled', now);
    expect(picked).toHaveLength(10);
    expect(picked.map((p) => p.shortcode)).not.toContain('PIN001');
  });
});

describe('retriable (Phase 39: a post already read is never read again)', async () => {
  const { retriable, MAX_TRIES } = await import('./watch.js');
  const now = new Date('2026-12-11T10:00:00Z');
  const ago = (min) => new Date(now.getTime() - min * 60_000);
  it('never re-reads a post that was read, whatever it found', () => {
    for (const outcome of ['events', 'teaser', 'recap', 'not_event'])
      expect(retriable({ outcome, tries: 1, updatedAt: ago(500) }, now)).toBe(false);
  });
  it('retries a failed read until MAX_TRIES', () => {
    expect(retriable({ outcome: 'error', tries: 1, updatedAt: ago(5) }, now)).toBe(true);
    expect(retriable({ outcome: 'error', tries: MAX_TRIES, updatedAt: ago(5) }, now)).toBe(false);
  });
  it('retries a read that never finished, but not one that is just starting', () => {
    expect(retriable({ outcome: 'pending', tries: 0, updatedAt: ago(5) }, now)).toBe(false);
    expect(retriable({ outcome: 'pending', tries: 0, updatedAt: ago(45) }, now)).toBe(true);
    expect(retriable({ outcome: 'pending', tries: MAX_TRIES, updatedAt: ago(45) }, now)).toBe(
      false,
    );
  });
});
