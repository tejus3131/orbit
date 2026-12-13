import { describe, expect, test } from 'vitest';

import { FEED_KINDS, type ActivityLine } from '../../lib/activity';
import { feedSentence, groupFeed } from './feed';

let id = 100;
const line = (over: Partial<ActivityLine>): ActivityLine => ({
  id: id--,
  kind: 'created',
  actorId: 'a',
  actor: 'Asha',
  agent: false,
  mine: false,
  at: '2026-12-10T12:00:00Z',
  board_id: 'b',
  board_name: 'Roadmap',
  card_id: 'c1',
  card_number: 1,
  card_title: 'Ship',
  to: null,
  subject: null,
  ...over,
});

describe('groupFeed', () => {
  test('cards added together are one item', () => {
    const items = groupFeed([line({}), line({ card_id: 'c2', card_number: 2 })]);
    expect(items).toHaveLength(1);
    expect(feedSentence(items[0]!)).toBe('added 2 cards');
  });

  test('several edits of one card are one "updated"', () => {
    const items = groupFeed([line({ kind: 'renamed' }), line({ kind: 'priority' })]);
    expect(items).toHaveLength(1);
    expect(feedSentence(items[0]!)).toBe('updated #1 Ship');
  });

  test('another person, an agent or a long gap starts a new item', () => {
    const items = groupFeed([
      line({}),
      line({ actorId: 'b' }),
      line({ agent: true }),
      line({ at: '2026-12-10T08:00:00Z' }),
    ]);
    expect(items).toHaveLength(4);
  });

  test('two people joining are two items', () => {
    const joined = { kind: 'member_joined', board_id: null, card_id: null };
    const items = groupFeed([
      line({ ...joined, subject: 'Bob' }),
      line({ ...joined, subject: 'Cara' }),
    ]);
    expect(items).toHaveLength(2);
  });

  test('every kind the read asks for has its own words', () => {
    for (const kind of FEED_KINDS) {
      const [item] = groupFeed([line({ kind, card_id: null, card_title: null })]);
      const text = feedSentence(item!);
      expect(text.includes('lists'), kind).toBe(kind.startsWith('list.'));
    }
    const [retired] = groupFeed([line({ kind: 'board.retired', card_id: null })]);
    expect(feedSentence(retired!)).toBe('retired the board Roadmap');
  });

  test('moves to different lists stay apart', () => {
    const items = groupFeed([
      line({ kind: 'moved', to: 'Done' }),
      line({ kind: 'moved', to: 'Review', card_id: 'c2', card_number: 2 }),
    ]);
    expect(items.map(feedSentence)).toEqual(['moved #1 Ship to Done', 'moved #2 Ship to Review']);
  });

  test('one person on one card is one row', () => {
    const items = groupFeed([
      line({ kind: 'resolved' }),
      line({ kind: 'moved', to: 'Done' }),
      line({}),
    ]);
    expect(items.map(feedSentence)).toEqual(['finished #1 Ship']);
  });
});
