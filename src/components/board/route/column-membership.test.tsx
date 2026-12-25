// The column membership switch (#134): the column's cards resolve from
// the store's membership index; the view contributes only its
// provisional (temp-id) rows until the echo ingests them.
import { describe, expect, it } from 'vitest';

import { columnCards } from './column-membership';
import type { CardView, ListRow } from '../../../lib/boards';

const cardAt = (id: string, listId: string, position: number, over: Partial<CardView> = {}) =>
  ({
    id,
    board_id: 'b1',
    list_id: listId,
    title: id,
    description: '',
    position,
    created_by: 'u1',
    created_at: '',
    updated_at: '',
    client_op: null,
    number: null,
    resolved_at: null,
    resolved_by: null,
    links: [],
    claim: null,
    status_line: '',
    needs_you: false,
    questions: [],
    comment_count: 0,
    last_comment_at: null,
    priority: null,
    tags: [],
    assignees: [],
    ...over,
  }) as CardView;

describe('columnCards (the store membership, #134)', () => {
  const cardsOfList = (listId: string) =>
    // `cardsOfList`'s contract: position-sorted at read time.
    ({
      l1: [cardAt('c1', 'l1', 1), cardAt('c2', 'l1', 2)],
      l2: [cardAt('c3', 'l2', 1), cardAt('c9', 'l2', 9, { resolved_at: 't' })],
    })[listId] ?? [];

  it('membership resolves from the store, position-sorted, resolved filtered', () => {
    const cards = columnCards({
      cardsOfList,
      viewCards: [],
      isTemp: () => false,
      listId: 'l1',
    });
    expect(cards.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(
      columnCards({ cardsOfList, viewCards: [], isTemp: () => false, listId: 'l2' }).map(
        (c) => c.id,
      ),
    ).toEqual(['c3']);
    expect(
      columnCards({ cardsOfList, viewCards: [], isTemp: () => false, listId: 'nope' }),
    ).toEqual([]);
  });

  it('a provisional (temp) card keeps its optimistic membership through the fallback', () => {
    // The store never carries a temp row: the optimistic card lives only
    // in the view until the echo's snapshot ingests the durable row.
    const temp = cardAt('temp-1', 'l2', 10);
    const cards = columnCards({
      cardsOfList,
      viewCards: [temp],
      isTemp: (id) => id === 'temp-1',
      listId: 'l2',
    });
    expect(cards.map((c) => c.id)).toEqual(['c3', 'temp-1']);
    // …and only in ITS list — another column never claims it.
    expect(
      columnCards({
        cardsOfList,
        viewCards: [temp],
        isTemp: (id) => id === 'temp-1',
        listId: 'l1',
      }).map((c) => c.id),
    ).toEqual(['c1', 'c2']);
  });

  it('a resolved provisional row stays hidden, like a resolved durable one', () => {
    const temp = cardAt('temp-1', 'l1', 10, { resolved_at: 't' });
    expect(
      columnCards({
        cardsOfList,
        viewCards: [temp],
        isTemp: (id) => id === 'temp-1',
        listId: 'l1',
      }).map((c) => c.id),
    ).toEqual(['c1', 'c2']);
  });

  it('both sources sort together by position (stable on ties — durable first)', () => {
    const temp = cardAt('temp-1', 'l1', 1);
    const cards = columnCards({
      cardsOfList,
      viewCards: [temp],
      isTemp: (id) => id === 'temp-1',
      listId: 'l1',
    });
    expect(cards.map((c) => c.id)).toEqual(['c1', 'temp-1', 'c2']);
  });
});
