// Below an EntityHeader: what you came for on the left, what it belongs to in
// a narrow column on the right. One under the other where there is no room.
import type { JSX } from '@solidjs/web';
import { For, Show } from 'solid-js';

import { SectionTitle } from '../ui/SectionTitle';
import { Skeleton } from '../ui/Feedback';
import { FOCUS } from '../ui/styles';

/** A list in its one frame. The rows take the frame's corners. */
export const ROWS =
  'divide-y divide-orb-line rounded-orb-md border border-orb-line bg-orb-surface shadow-orb-1 ' +
  '*:first:rounded-t-orb-md *:last:rounded-b-orb-md';

export function EntityColumns(props: { children: JSX.Element; side: JSX.Element }) {
  return (
    <div class="@container">
      <div class="grid gap-x-orb-6 gap-y-orb-5 @2xl:grid-cols-[minmax(0,1fr)_14rem]">
        <div class="flex min-w-0 flex-col gap-orb-5">{props.children}</div>
        <div class="flex min-w-0 flex-col gap-orb-5">{props.side}</div>
      </div>
    </div>
  );
}

export type SideRow = { id: string; label: string; detail: string; href?: string };

/** A part of the narrow column: names that lead somewhere, and one word on each. */
export function SideList(props: { title: string; rows: readonly SideRow[]; empty: string }) {
  return (
    <section>
      <SectionTitle>{props.title}</SectionTitle>
      <Show
        when={props.rows.length > 0}
        fallback={<p class="text-orb-md text-orb-text-2">{props.empty}</p>}
      >
        <ul class="-mx-orb-2">
          <For each={props.rows} keyed={(row) => row.id}>
            {(row) => {
              const line =
                'flex min-h-(--orb-control-md) items-center gap-orb-2 px-orb-2 pointer-coarse:min-h-11';
              const words = () => (
                <>
                  <span class="min-w-0 flex-1 truncate text-orb-md text-orb-text">
                    {row().label}
                  </span>
                  <span class="shrink-0 text-orb-sm text-orb-text-2">{row().detail}</span>
                </>
              );
              return (
                <li>
                  <Show when={row().href} fallback={<span class={line}>{words()}</span>}>
                    {(href) => (
                      <a href={href()} class={[line, 'rounded-orb-sm hover:bg-orb-bg-2', FOCUS]}>
                        {words()}
                      </a>
                    )}
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </section>
  );
}

/** Rows on their way, as high as the rows. */
export function RowsLoading(props: { count: number }) {
  return (
    <div class={ROWS} role="status" aria-label="Loading">
      <For each={Array.from({ length: props.count })}>
        {() => (
          <div class="flex h-12 items-center px-orb-4">
            <Skeleton class="h-4 w-2/3" />
          </div>
        )}
      </For>
    </div>
  );
}
