import { describe, expect, it } from 'vitest';
import { OBJECT_IDS, objectFor } from './objects.js';
import { toPublicItem } from '../catalog/index.js';

const item = (kind, genres = [], extra = {}) => ({ kind, genres, tags: [], title: 'x', ...extra });

describe('what a favourite brings into the room', () => {
  it('reads music by its genres, the most telling first', () => {
    expect(objectFor(item('song', ['Hip-Hop/Rap']))).toBe('boombox');
    expect(objectFor(item('album', ['indie rock', 'dream pop']))).toBe('amp');
    expect(objectFor(item('artist', ['indie folk', 'singer-songwriter']))).toBe('guitar');
    expect(objectFor(item('song', ['Bollywood']))).toBe('radio');
    expect(objectFor(item('song', ['Punjabi Pop']))).toBe('dhol');
    expect(objectFor(item('artist', ['qawwali', 'pop']))).toBe('harmonium');
    expect(objectFor(item('album', ['pop']))).toBe('disco');
  });
  it('reads films and books, directors and authors included', () => {
    expect(objectFor(item('film', ['Drama', 'Romance']))).toBe('flowers');
    expect(objectFor(item('film', ['Drama', 'Science Fiction']))).toBe('rocket');
    expect(objectFor(item('film', ['Drama']))).toBe('projector');
    expect(objectFor(item('book', [], { tags: ['fiction', 'psychology'] }))).toBe('chess');
    expect(objectFor(item('author', [], { tags: ['india in fiction'] }))).toBe('chai');
    expect(objectFor(item('book', [], { tags: ['fiction'] }))).toBe('typewriter');
  });
  it('knows a cricket film by its title', () => {
    expect(objectFor(item('film', ['Drama'], { title: 'M.S. Dhoni: The Untold Story' }))).toBe(
      'cricket',
    );
    expect(objectFor(item('book', ['Drama'], { title: '83' }))).not.toBe('cricket');
  });
  it('falls back to the language, then to the plain thing for its kind', () => {
    expect(objectFor(item('song'))).toBe('radio');
    expect(objectFor(item('film'))).toBe('projector');
    expect(objectFor(item('book'))).toBe('typewriter');
    expect(objectFor(item('artist'))).toBeNull();
    expect(objectFor(item('song', [], { language: 'hi' }))).toBe('radio');
    expect(objectFor(item('book', [], { language: 'ja' }))).toBe('bonsai');
    expect(objectFor(null)).toBeNull();
    expect(objectFor({ kind: 'nonsense', genres: ['pop'] })).toBeNull();
  });
  it('gives a starter favourite what the builder showed, whatever its genres, and its cover', () => {
    const kun = item('song', ['Bollywood'], { title: 'Kun Faya Kun' });
    expect(objectFor(kun)).toBe('harmonium');
    expect(objectFor(item('song', ['Alternative'], { title: 'Weird Fishes / Arpeggi' }))).toBe(
      'amp',
    );
    const typed = toPublicItem(item('book', [], { title: 'kafka on the shore', provider: 'text' }));
    expect(typed.object).toBe('bonsai');
    expect(typed.thumbUrl).toContain('covers.openlibrary.org');
  });
  it('only ever answers with a known object, and public items carry it', () => {
    expect(new Set(OBJECT_IDS).size).toBe(OBJECT_IDS.length);
    expect(toPublicItem(item('song', ['Bollywood'], { providerId: '1' })).object).toBe('radio');
    expect(toPublicItem(item('artist', [], { providerId: '1' }))).not.toHaveProperty('object');
  });
});
