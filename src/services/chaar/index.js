import { PUZZLES } from './puzzles.js';

// Chaar, the daily puzzle (Phase 55, spec §7.8). Sixteen tiles hide four groups of four; everyone gets
// the same board each day, and a new one at midnight IST. Pure: no database, no accounts.

const DAY_MS = 24 * 60 * 60 * 1000;
const IST_MS = 5.5 * 60 * 60 * 1000;
const istDay = (ms) => Math.floor((ms + IST_MS) / DAY_MS);

/** Board #1's day (IST). Set CHAAR_START to the launch date. */
export const DEFAULT_START = '2026-12-25';
export const startDay = (value = process.env.CHAAR_START) => {
  const ms = Date.parse(
    `${/^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : DEFAULT_START}T00:00Z`,
  );
  return Math.floor((Number.isNaN(ms) ? Date.parse(`${DEFAULT_START}T00:00Z`) : ms) / DAY_MS);
};

/** Today's number, from 1. Before the start date it is still 1. */
export const todayNumber = (now = Date.now(), start = startDay()) =>
  Math.max(1, istDay(now) - start + 1);

/** The next midnight IST, as an ISO time. */
export const nextBoardAt = (now = Date.now()) =>
  new Date((istDay(now) + 1) * DAY_MS - IST_MS).toISOString();

/** The 'YYYY-MM-DD' (IST) a board belongs to. */
export const dateOf = (n, start = startDay()) =>
  new Date((start + n - 1) * DAY_MS).toISOString().slice(0, 10);

// After the last board the list starts again; the number keeps counting.
export const boardFor = (n) => PUZZLES[(n - 1) % PUZZLES.length];

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** The sixteen tiles in the day's order: the same for everyone, and no row is a finished group. */
export const tilesFor = (n) => {
  const board = boardFor(n);
  const groupOf = new Map(board.flatMap((g, i) => g.words.map((w) => [w, i])));
  const rand = random(n * 7919);
  const tiles = [...groupOf.keys()];
  for (let tries = 0; tries < 50; tries += 1) {
    for (let i = tiles.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
    }
    const rows = [0, 4, 8, 12].map(
      (r) => new Set(tiles.slice(r, r + 4).map((w) => groupOf.get(w))),
    );
    if (rows.every((r) => r.size > 2)) break;
  }
  return tiles;
};

const publicGroup = (g, level) => ({ level, title: g.title, words: g.words });

/** Every group, for the end of a game. */
export const answersFor = (n) => boardFor(n).map(publicGroup);

/**
 * Four different tiles from the board → { result: 'right', group } | { result: 'close' } (three of a
 * group) | { result: 'no' } | null when the guess isn't four tiles of this board.
 */
export const gradeGuess = (n, words) => {
  const board = boardFor(n);
  const guess = new Set(words);
  if (guess.size !== 4) return null;
  const hits = board.map((g) => g.words.filter((w) => guess.has(w)).length);
  if (hits.reduce((a, h) => a + h, 0) !== 4) return null;
  const level = hits.indexOf(4);
  if (level >= 0) return { result: 'right', group: publicGroup(board[level], level) };
  return { result: hits.includes(3) ? 'close' : 'no' };
};
