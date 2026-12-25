// Everything on the board that waits for a person, answered from here.
import { For, Show } from 'solid-js';

import type { CardView, ListRow } from '../../lib/boards';
import type { CardMark } from '../../lib/card-links';
import { EmptyState } from '../ui/States';
import { WaitingCard } from './WaitingCard';

export function NeedsYouPanel(props: {
  cards: CardView[];
  lists: ListRow[];
  canEdit: boolean;
  onOpen: (cardId: string, clientOp: string | null) => void;
  onMark: (cardId: string, change: CardMark) => void;
}) {
  return (
    <Show
      when={props.cards.length > 0}
      fallback={<EmptyState icon="check-circle" title="Nothing here needs you" />}
    >
      <ul class="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <For each={props.cards} keyed={(card) => card.id}>
          {(card) => (
            <WaitingCard
              card={card()}
              where={props.lists.find((list) => list.id === card().list_id)?.name}
              canEdit={props.canEdit}
              onOpen={() => props.onOpen(card().id, card().client_op ?? null)}
              onMark={(change) => props.onMark(card().id, change)}
            />
          )}
        </For>
      </ul>
    </Show>
  );
}
