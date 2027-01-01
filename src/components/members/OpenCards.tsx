// The unfinished cards of a person or a team that the reader can open.
import type { JSX } from '@solidjs/web';
import { For, Show } from 'solid-js';

import { boardPath } from '../../lib/nav/addresses';
import type { OpenCard } from '../../lib/profile-view';
import { SectionTitle } from '../ui/SectionTitle';
import { CardRow } from './CardRow';
import { ROWS } from './EntityPage';

/** The read stops here (lib/profile-view.ts). */
const READ = 50;

export function OpenCards(props: {
  /** Null while the read has not answered. */
  cards: readonly OpenCard[] | null;
  workspaceId?: string;
  /** What stands in for the list until it is there. */
  waiting?: JSX.Element;
  empty: string;
}) {
  return (
    <section>
      <SectionTitle>Open cards</SectionTitle>
      <Show when={props.cards} fallback={props.waiting}>
        {(cards) => (
          <Show
            when={cards().length > 0}
            fallback={<p class="text-orb-md text-orb-text-2">{props.empty}</p>}
          >
            <ul class={ROWS}>
              <For each={cards()} keyed={(card) => card.id}>
                {(card) => (
                  <CardRow
                    id={card().id}
                    href={`${boardPath(card().boardId, props.workspaceId)}?card=${card().id}`}
                    number={card().number}
                    title={card().title}
                    where={[card().listName, card().boardName].filter(Boolean).join(' · ')}
                    priority={card().priority}
                  />
                )}
              </For>
            </ul>
            <Show when={cards().length === READ}>
              <p class="mt-orb-2 text-orb-sm text-orb-text-2">
                The first {READ}, most recently updated.
              </p>
            </Show>
          </Show>
        )}
      </Show>
    </section>
  );
}
