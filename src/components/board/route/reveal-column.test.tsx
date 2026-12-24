import { describe, expect, it } from 'vitest';

import { revealColumn } from './reveal-column';

const box = (left: number, right: number) => ({ left, right }) as DOMRect;

/** A board showing 0–600, holding one list at `left`–`right`. */
function moved(left: number, right: number): number {
  const board = document.createElement('div');
  board.innerHTML = '<section data-column="l1"></section>';
  board.scrollLeft = 1000;
  board.getBoundingClientRect = () => box(0, 600);
  board.firstElementChild!.getBoundingClientRect = () => box(left, right);
  revealColumn(board, 'l1');
  return board.scrollLeft - 1000;
}

describe('revealColumn', () => {
  it('leaves a list that shows where it is', () => expect(moved(150, 438)).toBe(0));
  it('brings one out from under the panel, no further', () => expect(moved(500, 788)).toBe(188));
  it('brings one back from the left', () => expect(moved(-60, 228)).toBe(-60));
  it('lines a list wider than the board up on its left', () => expect(moved(100, 900)).toBe(100));
});
