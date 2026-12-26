import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('axios', () => ({ default: { get: (...args) => get(...args) } }));

const { rarestPick, rarityLine } = await import('./rarityLine.js');
const { clearCoverCache, fetchCovers, isCoverUrl, largerCover } = await import('./covers.js');
const { allShadesCard, shadeCard } = await import('./templates.js');
const { renderPng } = await import('./render.js');

describe('rarestPick', () => {
  const items = [
    { title: 'Mainstream', userCount: 400 },
    { title: 'Only me', userCount: 1 },
    { title: 'Masaan', userCount: 4 },
    { title: 'Also rare', userCount: 4 },
    { title: 'Rarer', userCount: 3 },
  ];

  it('picks the rarest item listed by 2 to 10 people, ignoring the person alone', () => {
    expect(rarestPick(items)).toEqual({ title: 'Rarer', people: 3 });
  });

  it('prefers the higher-ranked item on a tie', () => {
    expect(rarestPick(items.slice(2, 4))).toEqual({ title: 'Masaan', people: 4 });
  });

  it('returns null when nothing qualifies', () => {
    expect(rarestPick([])).toBeNull();
    expect(
      rarestPick([
        { title: 'a', userCount: 1 },
        { title: 'b', userCount: 11 },
      ]),
    ).toBeNull();
    expect(rarestPick([{ title: 'a' }])).toBeNull();
  });
});

describe('rarityLine', () => {
  const base = { rarity: null, rarest: null, foundingNumber: null, population: 600 };

  it('shows the percentile from 70% up', () => {
    expect(rarityLine({ ...base, rarity: 84, rarest: { title: 'Masaan', people: 4 } })).toBe(
      'Rarer than 84% of Delhi',
    );
    expect(rarityLine({ ...base, rarity: 70 })).toBe('Rarer than 70% of Delhi');
  });

  it('below 70%, or without a percentile, names their rarest pick', () => {
    const rarest = { title: 'Masaan', people: 4 };
    expect(rarityLine({ ...base, rarity: 69, rarest })).toBe(
      'Only 4 people in Delhi have “Masaan” in their list',
    );
    expect(rarityLine({ ...base, rarest })).toContain('Only 4 people');
  });

  it('falls back to the founding line, then to the dot count', () => {
    expect(rarityLine({ ...base, rarity: 40, foundingNumber: 23 })).toBe('Founding dot #23');
    expect(rarityLine(base)).toBe('One of the first 600 dots in Delhi');
    expect(rarityLine({ ...base, population: 0 })).toBe('One of the first 1 dots in Delhi');
  });

  it('shortens a long title', () => {
    const line = rarityLine({ ...base, rarest: { title: 'A'.repeat(60), people: 2 } });
    expect(line.length).toBeLessThan(75);
    expect(line).toContain('…');
  });
});

describe('covers', () => {
  const CAA = 'https://coverartarchive.org/release/aaa/1-250.jpg';
  const jpeg = (type = 'image/jpeg') => ({
    data: Buffer.from([1, 2, 3]),
    headers: { 'content-type': type },
  });

  beforeEach(() => {
    get.mockReset();
    clearCoverCache();
  });

  it('only allows our providers’ https image hosts', () => {
    expect(isCoverUrl(CAA)).toBe(true);
    expect(isCoverUrl('https://image.tmdb.org/t/p/w185/x.jpg')).toBe(true);
    expect(isCoverUrl('https://covers.openlibrary.org/b/id/1-M.jpg')).toBe(true);
    expect(isCoverUrl('http://coverartarchive.org/x.jpg')).toBe(false);
    expect(isCoverUrl('https://evil.example/x.jpg')).toBe(false);
    expect(isCoverUrl('https://coverartarchive.org.evil.example/x.jpg')).toBe(false);
    expect(isCoverUrl('not a url')).toBe(false);
  });

  it('returns data URIs, remembers them, and never calls a disallowed host', async () => {
    get.mockResolvedValue(jpeg());
    const first = await fetchCovers([CAA, CAA, 'https://evil.example/x.jpg', null]);
    expect(first.missed).toBe(0);
    expect(first.covers.get(CAA)).toBe('data:image/jpeg;base64,AQID');
    await fetchCovers([CAA]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('leaves out covers that 404, are not images, or are too slow, and counts them', async () => {
    get.mockRejectedValueOnce({ response: { status: 404 } });
    const a = await fetchCovers([CAA]);
    expect(a.covers.size).toBe(0);
    expect(a.missed).toBe(1);

    clearCoverCache();
    get.mockResolvedValueOnce(jpeg('text/html'));
    expect((await fetchCovers([CAA])).missed).toBe(1);

    clearCoverCache();
    get.mockReturnValueOnce(new Promise(() => {})); // never answers
    const slow = await fetchCovers([CAA], { budgetMs: 30 });
    expect(slow.missed).toBe(1);
  });

  it('asks for a cover big enough to draw, and falls back to the stored one', async () => {
    const small = 'https://image.tmdb.org/t/p/w92/x.jpg';
    const big = 'https://image.tmdb.org/t/p/w342/x.jpg';
    expect(largerCover(small)).toBe(big);
    expect(largerCover('https://covers.openlibrary.org/b/id/1-S.jpg?default=false')).toBe(
      'https://covers.openlibrary.org/b/id/1-L.jpg?default=false',
    );
    expect(largerCover(CAA)).toBe(CAA);
    get.mockRejectedValueOnce(new Error('no such size'));
    get.mockResolvedValueOnce(jpeg());
    const { covers, missed } = await fetchCovers([small]);
    expect(get.mock.calls.map((c) => c[0])).toEqual([big, small]);
    expect(covers.has(small)).toBe(true);
    expect(missed).toBe(0);
  });

  it('does not retry a failed cover straight away', async () => {
    get.mockRejectedValue(new Error('boom'));
    await fetchCovers([CAA]);
    await fetchCovers([CAA]);
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('card templates', () => {
  const PIXEL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const data = {
    username: 'ananya',
    avatarId: 'av01',
    shade: 'music',
    archetype: { name: 'The Night Driver', line: 'Slow songs, empty roads.' },
    rarity: 40,
    rarest: { title: 'Masaan', people: 4 },
    foundingNumber: 23,
    population: 600,
    link: 'shades.example/u/ananya',
    lists: [
      {
        id: 'albums',
        items: [
          { title: 'cold/mess', cover: PIXEL },
          { title: 'An album without a cover', cover: null },
        ],
      },
      { id: 'artists', items: [{ title: 'Prateek Kuhad', cover: null }] },
    ],
  };

  it('shows no location on a person’s card, and an unlit outline', () => {
    const tree = JSON.stringify(shadeCard({ ...data, locality: 'Hauz Khas', area: [77.2, 28.5] }));
    expect(tree).not.toContain('Hauz Khas');
    expect(tree).not.toContain('Delhi NCR'); // the only place text left is the status line
    // The outline is an SVG data URI with no lit-area circles.
    const svg = Buffer.from(
      tree.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/)[1],
      'base64',
    ).toString();
    expect(svg).not.toContain('<circle');
  });

  it('draws the status line and cover tiles', () => {
    const tree = JSON.stringify(shadeCard(data));
    expect(tree).toContain('Only 4 people in Delhi have');
    expect(tree).toContain(PIXEL);
  });

  it('renders both story cards to PNG, with and without covers', async () => {
    const png = await renderPng(shadeCard(data), { width: 1080, height: 1920 });
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    const all = allShadesCard({
      ...data,
      shades: [
        {
          shade: 'music',
          top: [
            { title: 'cold/mess', cover: PIXEL },
            { title: 'x', cover: null },
          ],
          archetype: null,
        },
        { shade: 'film', top: [{ title: 'Masaan', cover: null }], archetype: null },
      ],
    });
    const png2 = await renderPng(all, { width: 1080, height: 1920 });
    expect(png2.subarray(1, 4).toString()).toBe('PNG');
  });
});
