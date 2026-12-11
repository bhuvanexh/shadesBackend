import { describe, expect, it } from 'vitest';
import { normalizeGroup, taggedHandles } from './groupDraft.js';

describe('taggedHandles', () => {
  it('finds @tags, not e-mails, minus the poster and known groups', () => {
    const caption =
      'islandbeauty.in x @misfits_official bring you @shirleysetia and @One8.Commune. Write to hi@misfits.in. @_misfits_official';
    expect(
      taggedHandles(caption, { own: '_misfits_official', skip: ['misfits_official'] }),
    ).toEqual(['shirleysetia', 'one8.commune']);
    expect(taggedHandles('', {})).toEqual([]);
  });
});

describe('normalizeGroup', () => {
  const profile = { name: 'Lodhi Reads', website: 'https://lodhireads.in' };
  it('keeps the AI’s good values and checks links', () => {
    const { fields, meta } = normalizeGroup(
      {
        is_organiser: true,
        name: 'Lodhi Reads',
        description: 'A silent reading club in Lodhi Garden every Sunday morning.',
        emoji: '📚',
        color: '#3E8E41',
        kind: 'book club',
        whatsapp_link: 'https://chat.whatsapp.com/abc',
        website: null,
        sessions: ['Every Sunday 10:30 am to 1:30 pm, Lodhi Garden'],
        areas: ['Lodhi Garden'],
      },
      { handle: 'lodhireads', profile },
    );
    expect(fields).toEqual({
      name: 'Lodhi Reads',
      description: 'A silent reading club in Lodhi Garden every Sunday morning.',
      emoji: '📚',
      color: '#3e8e41',
      links: {
        instagram: 'lodhireads',
        whatsapp: 'https://chat.whatsapp.com/abc',
        website: 'https://lodhireads.in/',
      },
    });
    expect(meta).toMatchObject({
      kind: 'book club',
      sessions: ['Every Sunday 10:30 am to 1:30 pm, Lodhi Garden'],
      warnings: [],
    });
  });

  it('falls back on bad values and warns about non-organisers', () => {
    const { fields, meta } = normalizeGroup(
      {
        is_organiser: false,
        name: '',
        description: '',
        emoji: 'books',
        color: 'blue',
        whatsapp_link: 'not a link',
        sessions: 'x',
      },
      { handle: 'somebrand', profile: { name: 'Some Brand' } },
    );
    expect(fields.name).toBe('Some Brand');
    expect(fields.emoji).toBe('✨');
    expect(fields.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(fields.links.whatsapp).toBe('');
    expect(meta.sessions).toEqual([]);
    expect(meta.warnings.join(' ')).toMatch(/doesn’t run events.*No description/);
  });
});
