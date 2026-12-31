import { describe, expect, it } from 'vitest';

import { placeAt } from './create-list-drag';
import { listMenu } from './list-menu';
import type { ListRow } from '../../../lib/boards';
import { columnsOf, placed, type ListPlace } from '../../../lib/list-layout';

const list = (id: string, position: number, column_id: string | undefined) =>
  ({ id, name: id, position, column_id, resolves_cards: false }) as ListRow;
/** A alone, then B over C, then D alone. */
const board = [list('D', 9, 'd'), list('A', 1, 'a'), list('C', 5, 'b'), list('B', 3, 'b')];

const shape = (lists: ListRow[]) =>
  columnsOf(lists)
    .map((column) => column.lists.map((l) => l.id).join('/'))
    .join(' ');
const after = (id: string, place: ListPlace) => {
  const to = placed(board, id, place, 'new');
  return to && shape(board.map((l) => (l.id === id ? { ...l, ...to } : l)));
};
const beside = (id: string, side: 'before' | 'after', stack = false): ListPlace => ({
  beside: id,
  side,
  stack,
});

describe('a board’s columns', () => {
  it('go by position, with stacked lists together', () => expect(shape(board)).toBe('A B/C D'));
  it('give every list its own column on a board saved before columns', () =>
    expect(shape(board.map((l) => ({ ...l, column_id: undefined }) as unknown as ListRow))).toBe(
      'A B C D',
    ));
});

describe('placing a list', () => {
  it('beside a whole column, never inside it', () => {
    expect(after('D', beside('C', 'before'))).toBe('A D B/C');
    expect(after('A', beside('B', 'after'))).toBe('B/C A D');
  });
  it('in another list’s column', () => {
    expect(after('D', beside('C', 'before', true))).toBe('A B/D/C');
    expect(after('A', beside('C', 'after', true))).toBe('B/C/A D');
  });
  it('up inside its own column', () =>
    expect(after('C', beside('B', 'before', true))).toBe('A C/B D'));
  it('out of its column, right after it', () => expect(after('B', 'out')).toBe('A C B D'));
  it('changes nothing where the list already stands, or next to one that is gone', () => {
    expect(after('A', beside('B', 'before'))).toBeNull();
    expect(after('C', beside('B', 'after', true))).toBeNull();
    expect(after('A', 'out')).toBeNull();
    expect(after('A', beside('gone', 'after'))).toBeNull();
  });
});

describe('the list menu', () => {
  const labels = (id: string) =>
    listMenu({
      columns: columnsOf(board),
      list: board.find((l) => l.id === id)!,
      move: () => {},
      finishCards: () => {},
      newCard: () => {},
    }).map((item) => item.label);
  it('offers only moves that go somewhere', () => {
    expect(labels('A')).toEqual(['New card', 'Move right', 'Finish cards moved here']);
    expect(labels('D')).toEqual([
      'New card',
      'Move left',
      'Stack under “C”',
      'Finish cards moved here',
    ]);
    expect(labels('B')).toEqual([
      'New card',
      'Move down',
      'Give it its own column',
      'Finish cards moved here',
    ]);
  });
});

describe('where a dragged list lands', () => {
  document.body.innerHTML =
    '<div data-list-column="b"><section data-column="B"></section><section data-column="C"></section></div>';
  const box = (left: number, top: number, width: number, height: number) => () =>
    ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
  const [column, b, c] = ['[data-list-column]', '[data-column=B]', '[data-column=C]'].map(
    (selector) => document.querySelector<HTMLElement>(selector)!,
  );
  column!.getBoundingClientRect = box(0, 0, 300, 400);
  b!.getBoundingClientRect = box(0, 0, 300, 200);
  c!.getBoundingClientRect = box(0, 200, 300, 200);
  const at = (dragged: string, target: Element, x: number, y: number) =>
    placeAt(columnsOf(board), dragged, target, { x, y });

  it('beside the column near its sides', () => {
    expect(at('D', b!, 10, 50)).toEqual({ beside: 'B', side: 'before', stack: false });
    expect(at('B', b!, 290, 50)).toEqual({ beside: 'C', side: 'after', stack: false });
  });
  it('above or below the list in the middle', () => {
    expect(at('D', c!, 150, 220)).toEqual({ beside: 'C', side: 'before', stack: true });
    expect(at('D', c!, 150, 390)).toEqual({ beside: 'C', side: 'after', stack: true });
  });
  it('nowhere over itself, or where it already stands', () => {
    expect(at('B', b!, 150, 50)).toBeNull();
    expect(at('B', c!, 150, 220)).toBeNull();
  });
});
