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
        children: { data: [{ media_type: 'IMAGE', media_url: 'a.jpg' }, { media_type: 'VIDEO', media_url: 'b.mp4' }] },
      }),
      m('VID001', '12-01', { media_type: 'VIDEO', media_url: undefined }),
    ]);
    expect(carousel).toMatchObject({ shortcode: 'CAR001', media: [{ url: 'a.jpg', kind: 'IMAGE' }, { url: 'b.mp4', kind: 'VIDEO' }] });
    expect(video.media).toEqual([]);
  });

  it('guesses pinned posts from date order (older ones listed on top)', () => {
    const posts = toPosts([m('PIN001', '06-01'), m('PIN002', '09-10'), m('NEW001', '12-02'), m('NEW002', '12-01')]);
    expect(posts.map((p) => p.pinned)).toEqual([true, true, false, false]);
    expect(toPosts([m('A0001', '12-02'), m('B0001', '12-01')]).some((p) => p.pinned)).toBe(false);
  });
});

describe('pickPosts', () => {
  const now = new Date('2026-12-03T12:00:00+05:30');
  const posts = toPosts([
    m('PIN001', '06-01'),
    ...Array.from({ length: 12 }, (_, i) => m(`NEW0${String(i).padStart(2, '0')}`, `11-${String(30 - i).padStart(2, '0')}`)),
  ]);
  it('a scan reads the pinned posts and the last 5', () => {
    const picked = pickPosts(posts, 'scan', now);
    expect(picked.map((p) => p.shortcode)).toEqual(['PIN001', 'NEW000', 'NEW001', 'NEW002', 'NEW003', 'NEW004']);
  });
  it('a scheduled check reads up to 10 recent posts and skips old ones', () => {
    const picked = pickPosts(posts, 'scheduled', now);
    expect(picked).toHaveLength(10);
    expect(picked.map((p) => p.shortcode)).not.toContain('PIN001');
  });
});
