import Parser from 'rss-parser';
import redis from '../../config/redis.js';

const parser = new Parser();

const CACHE_TTL_SEC = 24 * 60 * 60;
const cacheKey = (userId) => `goodreads:diary:${userId}`;

export const parseUserId = (input) => {
  const trimmed = String(input || '').trim();
  // accepts a raw numeric id, or a URL like https://www.goodreads.com/review/list_rss/123
  const match = trimmed.match(/list_rss\/(\d+)/i) || trimmed.match(/user\/show\/(\d+)/i);
  if (match) return match[1];
  if (/^\d+$/.test(trimmed)) return trimmed;
  throw new Error('Invalid Goodreads user id or URL');
};

export const fetchUserShelf = async (goodreadsUserId, shelf = 'read') => {
  const key = `${cacheKey(goodreadsUserId)}:${shelf}`;
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached);

  try {
    const feed = await parser.parseURL(
      `https://www.goodreads.com/review/list_rss/${goodreadsUserId}?shelf=${encodeURIComponent(shelf)}`,
    );
    const items = (feed.items || []).map((item) => ({
      title: item.title?.replace(/\s*\(.*\)\s*$/, '').trim(),
      author: item.author || item['author_name'] || null,
      addedAt: item.pubDate,
    }));
    await redis.set(key, JSON.stringify(items), 'EX', CACHE_TTL_SEC);
    return items;
  } catch (err) {
    // Goodreads RSS is marked beta in PRODUCT.md §6.3 — graceful failure is the default.
    throw new Error(
      "Couldn't fetch your Goodreads feed — Goodreads's public RSS is unreliable. Please fill manually.",
    );
  }
};

export const extractTopBooks = (items, limit = 10) =>
  items
    .slice(0, limit)
    .map((i) => i.title)
    .filter(Boolean);

export const extractTopAuthors = (items, limit = 10) => {
  const counts = {};
  items.forEach((i) => {
    if (i.author) counts[i.author] = (counts[i.author] || 0) + 1;
  });
  return Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, limit)
    .map(([name]) => name);
};
