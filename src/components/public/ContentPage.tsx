// The layout every page made for reading shares (docs, terms, privacy): a
// large title, a contents list that stays beside the text on a wide screen,
// and text at reading size (`prose-page` in app.css).
import type { JSX } from '@solidjs/web';
import { For, Show } from 'solid-js';

import { FOCUS } from '../ui/styles';

export type ContentLink = { id: string; title: string };

export function ContentPage(props: {
  title: string;
  /** One or two sentences under the title. */
  lead: JSX.Element;
  /** Small text under the lead, such as a date. */
  meta?: JSX.Element;
  /** Left out, the page has no contents list. */
  contents?: readonly ContentLink[];
  children: JSX.Element;
}) {
  return (
    <main class="mx-auto max-w-5xl px-orb-4 pb-16 text-orb-text">
      <header class="border-b border-orb-line pt-12 pb-10 sm:pt-20 sm:pb-12">
        <h1 class="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          {props.title}
        </h1>
        <p class="mt-orb-4 max-w-2xl text-lg leading-relaxed text-pretty text-orb-text-2">
          {props.lead}
        </p>
        <Show when={props.meta}>
          <p class="mt-orb-4 text-orb-base text-orb-text-3">{props.meta}</p>
        </Show>
      </header>
      <div
        class={[
          'pt-orb-6 lg:pt-12',
          { 'lg:grid lg:grid-cols-[13rem_minmax(0,44rem)] lg:gap-16': !!props.contents },
        ]}
      >
        <Show when={props.contents}>
          <nav
            aria-label="On this page"
            class="mb-orb-6 self-start rounded-orb-lg bg-orb-bg-1 p-orb-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:bg-transparent lg:p-0"
          >
            <p class="mb-orb-2 text-orb-base font-semibold">On this page</p>
            <ol class="sm:max-lg:columns-2">
              <For each={props.contents}>
                {(link) => (
                  <li class="break-inside-avoid">
                    <a
                      href={`#${link.id}`}
                      class={`block rounded-orb-xs py-1.5 text-orb-base text-orb-text-2 hover:text-orb-text pointer-coarse:py-orb-3 ${FOCUS}`}
                    >
                      {link.title}
                    </a>
                  </li>
                )}
              </For>
            </ol>
          </nav>
        </Show>
        <div class="prose-page min-w-0">{props.children}</div>
      </div>
    </main>
  );
}

/** The few facts most readers came for, above the full text. */
export function InShort(props: { points: readonly JSX.Element[]; note?: string }) {
  return (
    <aside aria-label="In short" class="prose-box">
      <p class="font-semibold">In short</p>
      <ul>
        <For each={props.points}>{(point) => <li>{point}</li>}</For>
      </ul>
      <Show when={props.note}>
        <p class="text-orb-base text-orb-text-2">{props.note}</p>
      </Show>
    </aside>
  );
}

/** A name beside its explanation, one row each; under it on a phone. */
export function Facts(props: { rows: readonly { name: JSX.Element; text: JSX.Element }[] }) {
  return (
    <dl class="prose-facts">
      <For each={props.rows}>
        {(row) => (
          <div>
            <dt>{row.name}</dt>
            <dd>{row.text}</dd>
          </div>
        )}
      </For>
    </dl>
  );
}
