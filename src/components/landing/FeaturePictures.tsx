// The landing page's small pictures of the product, drawn like BoardPreview
// with the app's own tokens. Sample data; each has one label for people who
// cannot see it.
import type { JSX } from '@solidjs/web';
import { For, Show } from 'solid-js';

import { Icon } from '../ui/Icon';

function Picture(props: { label: string; children: JSX.Element }) {
  return (
    <div
      role="img"
      aria-label={props.label}
      class="rounded-orb-lg border border-orb-line bg-orb-bg-1 p-orb-4 shadow-orb-2 sm:p-orb-5"
    >
      <div aria-hidden="true" class="flex flex-col gap-orb-3 text-orb-base">
        {props.children}
      </div>
    </div>
  );
}

function Face(props: { who: string }) {
  return (
    <span class="flex size-8 shrink-0 items-center justify-center rounded-orb-full bg-orb-sel text-orb-sm font-semibold">
      {props.who}
    </span>
  );
}

const CARD = 'rounded-orb-md border border-orb-line bg-orb-surface p-orb-4';

export function TalkPicture() {
  const messages = [
    { who: 'PS', name: 'Priya', text: 'Can we ship the guide on Friday?' },
    { who: 'MK', name: 'Milan', text: 'Yes. Design is done.', mention: '@Priya' },
    { who: 'LP', name: 'Lena', text: 'I’ll write the announcement.' },
  ];
  return (
    <Picture label="A card with three comments. One mentions Priya.">
      <div class={CARD}>
        <p class="text-orb-lg font-semibold">Draft the welcome guide</p>
        <p class="mt-1 text-orb-sm text-orb-text-3">#39 · In progress</p>
      </div>
      <For each={messages}>
        {(message) => (
          <div class="flex gap-orb-3">
            <Face who={message.who} />
            <div class="rounded-orb-lg bg-orb-bg-2 px-orb-3 py-orb-2">
              <p class="text-orb-sm font-semibold">{message.name}</p>
              <p>
                <Show when={message.mention}>
                  <span class="font-medium text-orb-accent-text">{message.mention} </span>
                </Show>
                {message.text}
              </p>
            </div>
          </div>
        )}
      </For>
    </Picture>
  );
}

export function AgentPicture() {
  return (
    <Picture label="An agent asks a question on a card, with three choices. One is recommended.">
      <div class={CARD}>
        <p class="text-orb-lg font-semibold">Fix the invite email</p>
        <p class="mt-1 text-orb-sm text-orb-text-3">#38 · Waiting for you</p>
      </div>
      <div class={CARD}>
        <p class="flex items-center gap-orb-2 text-orb-sm font-semibold text-orb-accent-text">
          <Icon name="robot" />
          Priya’s agent asks
        </p>
        <p class="mt-orb-2 text-orb-lg">Which screens should I test?</p>
        <div class="mt-orb-3 flex flex-wrap gap-orb-2 font-medium">
          <span class="rounded-orb-sm bg-orb-accent px-orb-3 py-1.5 text-orb-on-accent">
            Phone and laptop
          </span>
          <span class="rounded-orb-sm border border-orb-line-2 px-orb-3 py-1.5">Only phone</span>
          <span class="rounded-orb-sm border border-orb-line-2 px-orb-3 py-1.5">Every size</span>
        </div>
      </div>
    </Picture>
  );
}

export function AccessPicture() {
  const actions = ['Read', 'Create', 'Update', 'Delete'];
  const rows = [
    { name: 'Boards', on: 1 },
    { name: 'Cards', on: 3 },
    { name: 'Chat', on: 2 },
  ];
  return (
    <Picture label="A table of what an agent may do. It may read boards; read, create and update cards; read and write chat; and delete nothing.">
      <div class={CARD}>
        <div class="grid grid-cols-[1.3fr_repeat(4,1fr)] items-center gap-y-orb-4 text-center">
          <span />
          <For each={actions}>
            {(action) => <span class="text-orb-sm text-orb-text-2">{action}</span>}
          </For>
          <For each={rows}>
            {(row) => (
              <>
                <span class="text-left font-semibold">{row.name}</span>
                <For each={actions}>
                  {(_, i) => (
                    <span
                      class={[
                        'mx-auto flex size-6 items-center justify-center rounded-orb-xs border',
                        i() < row.on
                          ? 'border-orb-accent bg-orb-accent text-orb-on-accent'
                          : 'border-orb-line-2',
                      ]}
                    >
                      <Show when={i() < row.on}>
                        <Icon name="check" />
                      </Show>
                    </span>
                  )}
                </For>
              </>
            )}
          </For>
        </div>
      </div>
    </Picture>
  );
}
