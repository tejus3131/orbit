// The board's finished cards, with the way back for each (0059).
import { For, Show, createSignal } from 'solid-js';

import type { CardView, ListRow } from '../../../lib/boards';
import { Button } from '../../ui/Button';
import { SectionTitle } from '../../ui/SectionTitle';
import { FOCUS } from '../../ui/styles';

const PAGE = 20;

export function FinishedCards(props: {
  boardId: string;
  cards: CardView[];
  lists: ListRow[];
  canEdit: boolean;
  onReopen: (cardId: string) => void;
}) {
  const [shown, setShown] = createSignal(PAGE);
  const when = (card: CardView) =>
    new Date(card.resolved_at!).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return (
    <section>
      <SectionTitle
        actions={
          <Show when={props.cards.length > 0}>
            <a
              href={`/search?board=${props.boardId}&resolved=resolved`}
              class={`rounded-orb-xs text-orb-sm text-orb-text-2 underline hover:text-orb-text ${FOCUS}`}
            >
              Search these
            </a>
          </Show>
        }
      >
        Finished cards{' '}
        <span class="font-normal tabular-nums text-orb-text-2">{props.cards.length}</span>
      </SectionTitle>
      <Show
        when={props.cards.length > 0}
        fallback={<p class="text-orb-sm text-orb-text-2">No finished cards on this board.</p>}
      >
        <ul>
          <For each={props.cards.slice(0, shown())}>
            {(card) => (
              <li class="flex min-h-11 items-center gap-orb-2 py-orb-1">
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-orb-md text-orb-text">{card.title}</span>
                  <span class="block truncate text-orb-sm text-orb-text-2">
                    #{card.number ?? '–'} ·{' '}
                    {props.lists.find((list) => list.id === card.list_id)?.name ?? 'a deleted list'}{' '}
                    · {when(card)}
                  </span>
                </span>
                <Show when={props.canEdit}>
                  <Button variant="ghost" size="sm" onClick={() => props.onReopen(card.id)}>
                    Reopen
                  </Button>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Show when={props.cards.length > shown()}>
          <Button variant="ghost" size="sm" onClick={() => setShown(shown() + PAGE)}>
            Show more ({props.cards.length - shown()} left)
          </Button>
        </Show>
      </Show>
    </section>
  );
}
