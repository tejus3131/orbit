// The landing page's picture of the product: a board drawn with the app's own
// tokens, so it follows light and dark, stays sharp and costs no image bytes.
// Sample data, and the caption says so.
import { For, Show } from 'solid-js';

import { Icon } from '../ui/Icon';

type SampleCard = { n: number; title: string; who: string; done?: boolean };

const COLUMNS: { name: string; cards: SampleCard[] }[] = [
  {
    name: 'To do',
    cards: [
      { n: 41, title: 'Write the launch checklist', who: 'LP' },
      { n: 44, title: 'Pick a date for the demo', who: 'MK' },
    ],
  },
  {
    name: 'In progress',
    cards: [
      { n: 38, title: 'Fix the invite email on small screens', who: 'PN' },
      { n: 39, title: 'Draft the welcome guide', who: 'PS' },
    ],
  },
  {
    name: 'Done',
    cards: [{ n: 35, title: 'Sign in with a passkey', who: 'KI', done: true }],
  },
];

export function BoardPreview() {
  return (
    <figure class="mx-auto w-full max-w-5xl">
      <div
        role="img"
        aria-label="A board with three lists, To do, In progress and Done. An AI agent has left a comment on one card, marked as written via an agent."
        class="rounded-orb-lg border border-orb-line bg-orb-bg-1 p-orb-3 text-left shadow-orb-2"
      >
        <div aria-hidden="true" class="grid gap-orb-3 sm:grid-cols-3">
          <For each={COLUMNS}>
            {(column) => (
              <div
                class={[
                  'flex flex-col gap-orb-2',
                  { 'max-sm:hidden': column.name !== 'In progress' },
                ]}
              >
                <p class="text-orb-base font-semibold text-orb-text-2">{column.name}</p>
                <For each={column.cards}>
                  {(card) => (
                    <div class="rounded-orb-md border border-orb-line bg-orb-surface p-orb-3 shadow-orb-1">
                      <p class="text-orb-base text-orb-text sm:text-orb-lg">{card.title}</p>
                      <div class="mt-orb-2 flex items-center justify-between text-orb-sm text-orb-text-3">
                        <span class="flex items-center gap-orb-1">
                          <Show when={card.done}>
                            <Icon name="check-circle" />
                          </Show>
                          #{card.n}
                        </span>
                        <span class="flex h-5 min-w-5 items-center justify-center rounded-orb-full bg-orb-sel px-1 font-medium text-orb-text">
                          {card.who}
                        </span>
                      </div>
                    </div>
                  )}
                </For>
                <Show when={column.name === 'In progress'}>
                  <div class="rounded-orb-md border border-orb-line bg-orb-bg p-orb-3 text-orb-base text-orb-text-2">
                    <p class="flex items-center gap-orb-1 font-medium text-orb-text">
                      <Icon name="chat-circle" />
                      Priya’s agent
                    </p>
                    <p class="mt-1">#38 is fixed on a phone. Ready for you to check.</p>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
      </div>
      <figcaption class="mt-orb-2 text-center text-orb-sm text-orb-text-3">
        An example board with sample data.
      </figcaption>
    </figure>
  );
}
