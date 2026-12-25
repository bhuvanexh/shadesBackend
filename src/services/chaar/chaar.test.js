import { describe, expect, it } from 'vitest';
import { PUZZLES } from './puzzles.js';
import {
  answersFor,
  boardFor,
  dateOf,
  gradeGuess,
  nextBoardAt,
  startDay,
  tilesFor,
  todayNumber,
} from './index.js';

// All ways to split the sixteen tiles so that every group gets four tiles that fit it.
const solutions = (board) => {
  const found = [];
  const combos = (list, k) =>
    k === 0
      ? [[]]
      : list.flatMap((w, i) => combos(list.slice(i + 1), k - 1).map((rest) => [w, ...rest]));
  const walk = (i, used, picks) => {
    if (i === board.length) return void found.push(picks);
    const fits = [...board[i].words, ...board[i].decoys].filter((w) => !used.has(w));
    for (const c of combos(fits, 4)) walk(i + 1, new Set([...used, ...c]), [...picks, c]);
  };
  walk(0, new Set(), []);
  return found;
};

describe('Chaar boards', () => {
  it.each(PUZZLES.map((p, i) => [i + 1, p]))('board %i is fair', (_n, board) => {
    expect(board).toHaveLength(4);
    const tiles = board.flatMap((g) => g.words);
    expect(board.every((g) => g.words.length === 4 && g.title)).toBe(true);
    expect(new Set(tiles).size).toBe(16);
    // A decoy is a tile from another group of the same board.
    for (const g of board)
      for (const d of g.decoys) {
        expect(tiles).toContain(d);
        expect(g.words).not.toContain(d);
      }
    expect(tiles.every((w) => w === w.trim() && w.length <= 32)).toBe(true);
    expect(solutions(board)).toHaveLength(1);
  });

  it('never repeats a group title', () => {
    const titles = PUZZLES.flatMap((p) => p.map((g) => g.title));
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe('the calendar', () => {
  const start = startDay('2026-12-25');
  it('changes at midnight IST, not UTC', () => {
    expect(todayNumber(Date.parse('2026-12-25T18:29:59Z'), start)).toBe(1);
    expect(todayNumber(Date.parse('2026-12-25T18:30:00Z'), start)).toBe(2);
    expect(nextBoardAt(Date.parse('2026-12-25T12:00:00Z'))).toBe('2026-12-25T18:30:00.000Z');
    expect(dateOf(1, start)).toBe('2026-12-25');
    expect(dateOf(9, start)).toBe('2027-01-02');
  });
  it('is board 1 before the start, and starts again after the last board', () => {
    expect(todayNumber(Date.parse('2026-01-01T00:00:00Z'), start)).toBe(1);
    expect(boardFor(PUZZLES.length + 1)).toBe(PUZZLES[0]);
  });
  it('ignores a start date it cannot read', () => {
    expect(startDay('soon')).toBe(startDay('2026-12-25'));
    expect(startDay('2026-99-99')).toBe(startDay('2026-12-25'));
  });
});

describe('playing', () => {
  it('deals the same sixteen tiles to everyone, never sorted into groups', () => {
    for (let n = 1; n <= PUZZLES.length; n += 1) {
      const tiles = tilesFor(n);
      expect(tiles).toEqual(tilesFor(n));
      expect([...tiles].sort()).toEqual(
        boardFor(n)
          .flatMap((g) => g.words)
          .sort(),
      );
      const rows = [0, 4, 8, 12].map((r) => tiles.slice(r, r + 4));
      for (const row of rows) expect(gradeGuess(n, row).result).toBe('no');
    }
  });
  it('grades a guess', () => {
    const [a, c] = answersFor(1);
    expect(gradeGuess(1, a.words)).toEqual({ result: 'right', group: a });
    expect(gradeGuess(1, [...a.words.slice(0, 3), c.words[0]])).toEqual({ result: 'close' });
    expect(gradeGuess(1, [...a.words.slice(0, 2), ...c.words.slice(0, 2)])).toEqual({
      result: 'no',
    });
  });
  it('refuses anything that is not four tiles of the board', () => {
    const [a] = answersFor(1);
    expect(gradeGuess(1, a.words.slice(0, 3))).toBeNull();
    expect(gradeGuess(1, [a.words[0], a.words[0], a.words[1], a.words[2]])).toBeNull();
    expect(gradeGuess(1, [...a.words.slice(0, 3), 'NOT A TILE'])).toBeNull();
  });
});
