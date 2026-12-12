// The header of public pages (no panes, ADR-0036): the way home to `/` and one
// button that says whether you are signed in.
import { Loading, Show } from 'solid-js';

import type { MeProfile } from '../lib/auth';
import { appName } from '../lib/brand';
import { AUTH, OPEN } from '../lib/nav/addresses';

export function PublicHeader(props: { me: () => MeProfile | null }) {
  const button =
    'rounded-lg px-3 py-1.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white';
  return (
    <nav class="sticky top-0 z-40 flex h-12 items-center justify-between border-b border-neutral-200 bg-white/80 px-4 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/80">
      <a href="/" class="flex items-center gap-2">
        <span class="flex h-5 w-5 items-center justify-center rounded bg-indigo-600 text-[11px] font-bold text-white">
          F
        </span>
        <span class="text-sm font-semibold tracking-tight">{appName}</span>
      </a>
      <Loading fallback={<span />}>
        <Show
          when={props.me()}
          fallback={
            <a href={AUTH} class={button}>
              Sign in
            </a>
          }
        >
          <a href={OPEN} class={button}>
            Open {appName}
          </a>
        </Show>
      </Loading>
    </nav>
  );
}
