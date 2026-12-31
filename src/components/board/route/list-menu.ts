// What a list's menu offers: every move a drag can make, one step at a time,
// for the keyboard and for touch, and the switch that finishes cards.
import type { MenuItem } from '../../ui/Popover';
import type { ListRow } from '../../../lib/boards';
import type { ListColumn, ListPlace } from '../../../lib/list-layout';

export function listMenu(options: {
  columns: readonly ListColumn[];
  list: ListRow;
  move: (place: ListPlace) => void;
  finishCards: (on: boolean) => void;
  newCard: () => void;
}): MenuItem[] {
  const { columns, list } = options;
  const at = columns.findIndex((column) => column.lists.some((l) => l.id === list.id));
  const own = columns[at]?.lists ?? [];
  const row = own.findIndex((l) => l.id === list.id);
  const items: MenuItem[] = [{ label: 'New card', onSelect: options.newCard }];
  const offer = (
    label: string,
    beside: ListRow | undefined,
    side: 'before' | 'after',
    stack: boolean,
  ) => {
    if (beside)
      items.push({ label, onSelect: () => options.move({ beside: beside.id, side, stack }) });
  };
  if (own.length > 1) {
    offer('Move up', own[row - 1], 'before', true);
    offer('Move down', own[row + 1], 'after', true);
    items.push({ label: 'Give it its own column', onSelect: () => options.move('out') });
  } else {
    const left = columns[at - 1]?.lists.at(-1);
    offer('Move left', left, 'before', false);
    offer('Move right', columns[at + 1]?.lists[0], 'after', false);
    offer(`Stack under “${left?.name}”`, left, 'after', true);
  }
  items.push({
    label: list.resolves_cards ? 'Stop finishing cards moved here' : 'Finish cards moved here',
    icon: 'check-circle',
    onSelect: () => options.finishCards(!list.resolves_cards),
  });
  return items;
}
