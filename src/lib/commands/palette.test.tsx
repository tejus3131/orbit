import { describe, expect, it } from 'vitest';

import { matchCards, paletteItems, parsePaletteQuery, type PaletteData } from './palette';
import type { Command } from './registry';

const command = (id: string, group: Command['group'], title: string): Command => ({
  id,
  group,
  title,
  run: () => {},
});

const card = (id: string, number: number, title: string, resolved_at: string | null = null) => ({
  id,
  number,
  title,
  board_id: 'b1',
  board_name: 'Design',
  resolved_at,
});

const data: PaletteData = {
  workspaceId: 'w',
  commands: [
    command('palette', 'Help', 'Search or jump'),
    command('go.people', 'Go to', 'People'),
    command('theme.dark', 'You', 'Dark theme'),
    command('card.finish', 'Do', 'Finish #1'),
  ],
  places: [{ href: '/b/b1?card=c1', title: '#1 Colours', context: 'Design', boardId: 'b1', at: 0 }],
  boards: [{ id: 'b1', name: 'Design' }],
  detail: {
    members: [
      {
        user_id: 'u',
        person_id: 'p',
        role: 'member',
        display_name: 'Asha',
        email: 'asha@example.test',
        avatar_url: null,
        created_at: '',
      },
    ],
    teams: [{ id: 't', name: 'Designers', description: '', members: [] }],
    tags: [{ id: 'g', name: 'design', description: '' }],
  },
  cards: [card('c1', 1, 'Design the colours')],
};

const rows = (query: string) =>
  paletteItems(query, data).map((item) => `${item.group}:${item.title}`);

describe('the palette list', () => {
  it('opens on recent places, then what this screen does, never itself', () => {
    expect(rows('')).toEqual([
      'Recent:#1 Colours',
      'Do:Finish #1',
      'You:Dark theme',
      'Go to:People',
    ]);
    expect(paletteItems('', data)[0].href).toBe('/w/w/b/b1?card=c1');
  });

  it('groups everything a word reaches, at canonical addresses', () => {
    expect(rows('design')).toEqual([
      'Boards:Design',
      'Teams:Designers',
      'Cards:#1 Design the colours',
      'Tags:design',
      'Search:Search all cards for “design”',
    ]);
    expect(paletteItems('design', data).map((item) => item.href)).toEqual([
      '/w/w/b/b1',
      '/w/w/t/t',
      '/w/w/b/b1?card=c1',
      '/w/w/tags/g',
      '/search?q=design',
    ]);
    expect(paletteItems('asha', data)[0].href).toBe('/w/w/p/p');
  });

  it('narrows by prefix', () => {
    expect(rows('@')).toEqual(['People:Asha', 'Teams:Designers']);
    expect(rows('#des')).toEqual(['Tags:design']);
    expect(rows('>theme')).toEqual(['You:Dark theme']);
    expect(parsePaletteQuery('#12')).toEqual({ only: null, text: '#12' });
  });

  it('keeps a match inside a word below the things that start with it', () => {
    expect(rows('e').indexOf('More places:People')).toBeGreaterThan(
      rows('e').indexOf('Boards:Design'),
    );
  });

  it('offers one way to copy the link', () => {
    const commands = [
      command('share', 'Do', 'Copy a link'),
      command('link.copy', 'Do', 'Copy link'),
    ];
    expect(paletteItems('>', { ...data, commands }).map((item) => item.key)).toEqual(['share']);
  });

  it('puts a card asked for by number first', () => {
    expect(rows('#1')[0]).toBe('Cards:#1 Design the colours');
  });
});

describe('saved cards', () => {
  const saved = [card('a', 1, 'Alpha'), card('b', 2, 'Beta alpha'), card('c', 3, 'Old', 'then')];

  it('ranks a title start first and leaves finished cards to their number', () => {
    expect(matchCards(saved, 'alpha').map((c) => c.id)).toEqual(['a', 'b']);
    expect(matchCards(saved, 'old')).toEqual([]);
    expect(matchCards(saved, '#3').map((c) => c.id)).toEqual(['c']);
  });
});
