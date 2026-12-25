/** Show the end of a list, where a card you just added lands: a long list
 *  (#139) can have it below what is drawn. Two frames: the card paints first. */
export function showListEnd(listId: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const column = document.querySelector<HTMLElement>(`[data-column="${CSS.escape(listId)}"]`);
      const cards = column?.querySelector<HTMLElement>('[data-cards-scroll]');
      const board = column?.closest<HTMLElement>('[data-scroll-area="board"]');
      if (board) revealColumn(board, listId);
      if (cards) cards.scrollTop = cards.scrollHeight;
    }),
  );
}

/** Scroll the board sideways only as far as it takes to show a whole list,
 *  and not at all when it already shows. A list wider than the board lines
 *  up on its left edge. */
export function revealColumn(board: HTMLElement, listId: string): void {
  const column = board.querySelector(`[data-column="${CSS.escape(listId)}"]`);
  if (!column) return;
  const view = board.getBoundingClientRect();
  const list = column.getBoundingClientRect();
  const past = list.right - view.right;
  const before = list.left - view.left;
  if (past > 0) board.scrollLeft += Math.min(past, before);
  else if (before < 0) board.scrollLeft += before;
}
