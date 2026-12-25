// The cards of a board that wait for a person, the most pressing first.
import { createMemo } from 'solid-js';

import type { CardView } from '../../../lib/boards';
import { useEntities } from '../../../lib/entity-store';
import type { BoardSync } from './create-board-sync';

const RANK = ['urgent', 'high', 'medium', 'low'];
const rank = (card: CardView) => {
  const at = RANK.indexOf(card.priority ?? '');
  return at < 0 ? RANK.length : at;
};

export function createWaiting(sync: BoardSync): () => CardView[] {
  const entities = useEntities();
  return createMemo(() =>
    sync
      .view()
      .cards.map((card) => ({ ...card, ...entities.cardById(card.id) }))
      .filter((card) => card.needs_you && !card.resolved_at)
      .sort((a, b) => rank(a) - rank(b) || (a.number ?? Infinity) - (b.number ?? Infinity)),
  );
}
