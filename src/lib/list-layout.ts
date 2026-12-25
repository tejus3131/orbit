// How a board's lists are arranged: their order, and which share a column.
// `placed` mirrors mcp_move_list (0156), so a move shows at once exactly
// where the server will put it.
import type { ListRow } from './boards';

/** Where a list goes. `stack` shares the other list's column; without it the
 *  list stands beside that whole column. `out` leaves the shared column. */
export type ListPlace = { beside: string; side: 'before' | 'after'; stack: boolean } | 'out';

export type ListColumn = { id: string; lists: ListRow[] };

/** A board saved on this device before 0156 has no column ids. */
const columnOf = (list: ListRow): string => list.column_id ?? list.id;

/** The board's columns, left to right, each with its lists top to bottom. */
export function columnsOf(lists: readonly ListRow[]): ListColumn[] {
  const columns = new Map<string, ListRow[]>();
  for (const list of [...lists].sort((a, b) => a.position - b.position)) {
    const column = columns.get(columnOf(list));
    if (column) column.push(list);
    else columns.set(columnOf(list), [list]);
  }
  return [...columns].map(([id, inColumn]) => ({ id, lists: inColumn }));
}

/** The list's new position and column; null when it already stands there, or
 *  the list to put it beside is gone. */
export function placed(
  lists: readonly ListRow[],
  listId: string,
  place: ListPlace,
  newColumnId: string,
): { position: number; column_id: string } | null {
  const order = columnsOf(lists).flatMap((column) => column.lists);
  const list = order.find((l) => l.id === listId);
  if (!list) return null;
  const others = order.filter((l) => l.id !== listId);
  const beside = place === 'out' ? list : others.find((l) => l.id === place.beside);
  if (!beside) return null;
  const stack = place !== 'out' && place.stack;
  const before = place !== 'out' && place.side === 'before';
  const next = stack
    ? others.indexOf(beside)
    : before
      ? others.findIndex((l) => columnOf(l) === columnOf(beside))
      : others.findLastIndex((l) => columnOf(l) === columnOf(beside));
  if (next === -1) return null;
  const at = before ? next : next + 1;

  const alone = !others.some((l) => columnOf(l) === columnOf(list));
  const settled = stack ? columnOf(list) === columnOf(beside) : alone;
  if (settled && order.indexOf(list) === at) return null;

  const above = others[at - 1]?.position ?? others[at]!.position - 2;
  const below = others[at]?.position ?? above + 2;
  return { position: (above + below) / 2, column_id: stack ? columnOf(beside) : newColumnId };
}
