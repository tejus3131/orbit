// Dragging a list by its header: which place the pointer means, and the drop.
// Near a column's side the list stands beside it; over a list it joins that
// list's column, above or below.
import { createSignal } from 'solid-js';

import { placed, type ListColumn, type ListPlace } from '../../../lib/list-layout';

const SIDE_PX = 56;

type Place = Exclude<ListPlace, 'out'>;

/** The place a point means, or null where the list would not move. */
export function placeAt(
  columns: readonly ListColumn[],
  dragged: string,
  target: Element | null,
  point: { x: number; y: number },
): Place | null {
  const element = target?.closest<HTMLElement>('[data-list-column]');
  const column = columns.find((c) => c.id === element?.dataset.listColumn);
  if (!element || !column) return null;
  const box = element.getBoundingClientRect();
  const side = Math.min(SIDE_PX, box.width / 3);
  const left = point.x < box.left + side;
  let place: Place | null = null;
  if (left || point.x > box.right - side) {
    const beside = column.lists.find((list) => list.id !== dragged);
    if (beside) place = { beside: beside.id, side: left ? 'before' : 'after', stack: false };
  } else {
    const over = target!.closest<HTMLElement>('[data-column]');
    const listId = over?.dataset.column;
    if (over && listId && listId !== dragged) {
      const { top, height } = over.getBoundingClientRect();
      const before = point.y < top + height / 2;
      place = { beside: listId, side: before ? 'before' : 'after', stack: true };
    }
  }
  const lists = columns.flatMap((c) => c.lists);
  return place && placed(lists, dragged, place, '') ? place : null;
}

export function createListDrag(options: {
  columns: () => readonly ListColumn[];
  dragging: () => string | null;
  setDragging: (listId: string | null) => void;
  move: (listId: string, place: ListPlace) => void;
}) {
  const [hint, setHint] = createSignal<Place | null>(null);
  const end = () => {
    options.setDragging(null);
    setHint(null);
  };
  return {
    hint,
    // The browser pictures the header as the drag starts; dimming the list in
    // the same tick would dim the picture.
    start: (listId: string) => void setTimeout(() => options.setDragging(listId), 0),
    end,
    onDragOver: (event: DragEvent) => {
      const dragged = options.dragging();
      if (!dragged) return;
      event.preventDefault();
      const target = event.target as Element | null;
      // Between two columns the last answer still holds.
      if (!target?.closest('[data-list-column]')) return;
      const next = placeAt(options.columns(), dragged, target, {
        x: event.clientX,
        y: event.clientY,
      });
      setHint((was) =>
        was?.beside === next?.beside && was?.side === next?.side && was?.stack === next?.stack
          ? was
          : next,
      );
    },
    onDrop: (event: DragEvent) => {
      const dragged = options.dragging();
      const place = hint();
      if (!dragged) return;
      event.preventDefault();
      // The moved list is drawn anew, so its own dragend may never come.
      end();
      if (place) options.move(dragged, place);
    },
  };
}
