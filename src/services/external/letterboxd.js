import Parser from 'rss-parser';
import redis from '../../config/redis.js';

const parser = new Parser({
  customFields: {
    item: [['letterboxd:filmYear', 'filmYear'], ['letterboxd:memberRating', 'rating']],
  },
});

const CACHE_TTL_SEC = 24 * 60 * 60;
const cacheKey = (username) => `letterboxd:diary:${username}`;

export const fetchUserDiary = async (username) => {
  const key = cacheKey(username);
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached);

  const feed = await parser.parseURL(`https://letterboxd.com/${username}/rss/`);
  const diary = feed.items.map((item) => ({
    title: item.title?.replace(/, \d{4} - .*$/, '').trim(),
    year: item.filmYear,
    rating: parseFloat(item.rating) || null,
    watchedAt: item.pubDate,
  }));

  await redis.set(key, JSON.stringify(diary), 'EX', CACHE_TTL_SEC);
  return diary;
};

export const extractFavorites = (diary) =>
  diary
    .filter((d) => d.rating !== null && d.rating >= 4)
    .map((d) => `${d.title}${d.year ? ` (${d.year})` : ''}`);

export const parseUsername = (input) => {
  const trimmed = String(input || '').trim();
  const match = trimmed.match(/letterboxd\.com\/([^/?#]+)/i);
  return match ? match[1] : trimmed;
};
