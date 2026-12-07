// The column's membership (#134 phase 2, the store switch): the cards of
// one list resolve from the entity store's membership index
// (`cardsOfList`), not from the view slice threaded through a filter —
// the staleness bug ui-data.md names. A drag or rename writes the store
// row and its index in the same pass as the view, so the column re-sorts
// in that frame with zero refetches.
//
// The view keeps exactly one job here: its PROVISIONAL (temp-id) rows.
// The store never carries one until the echo's snapshot ingests the
// durable row, so the optimistic card keeps its membership — and its
// place — through that fallback path, keyed on the view's own list_id.
// Resolved cards stay in the store (hidden, not gone — 0059) and filter
// here, exactly as the view slice always filtered them.
import type { CardEntity } from '../../../lib/entity-store';
import type { CardView } from '../../../lib/boards';

export function columnCards(options: {
  /** The store's membership read: `cardsOfList`, position-sorted. */
  cardsOfList: (listId: string) => CardEntity[];
  /** The board view's full card slice (the provisional rows' home). */
  viewCards: CardView[];
  isTemp: (id: string) => boolean;
  listId: string;
}): CardView[] {
  const durable = options.cardsOfList(options.listId).filter((card) => !card.resolved_at);
  const provisional = options.viewCards.filter(
    (card) => card.list_id === options.listId && options.isTemp(card.id) && !card.resolved_at,
  );
  if (provisional.length === 0) {
    // `cardsOfList` is position-sorted already — the pass-through keeps
    // the store's row references (no churn for `<For>`).
    return durable as CardView[];
  }
  // One sort over both sources: the column's own order (position,
  // ascending — the store's read-time sort and the view merge's agree).
  return [...durable, ...provisional].sort((a, b) => a.position - b.position) as CardView[];
}
