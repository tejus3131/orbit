// The top of a page about one thing (a person, a team, a tag): its picture,
// its name, the line that matters, then what you can do. All three pages use
// it, so they read as one family.
import type { JSX } from '@solidjs/web';

import { nameColor } from '../ui/name-color';
import { Skeleton } from '../ui/Feedback';

const HEAD = 'mb-orb-6 flex flex-wrap items-center gap-x-orb-4 gap-y-orb-3';

export function EntityHeader(props: {
  picture: JSX.Element;
  title: string;
  children?: JSX.Element;
  actions?: JSX.Element;
}) {
  return (
    <header class={HEAD}>
      {props.picture}
      <div class="min-w-0 flex-1 basis-56">
        <h1 class="truncate text-orb-xl font-semibold text-orb-text">{props.title}</h1>
        <div class="flex flex-col items-start text-orb-md text-orb-text-2">{props.children}</div>
      </div>
      <div class="flex items-center gap-orb-1">{props.actions}</div>
    </header>
  );
}

/** The picture of what has no face: a mark on its own colour, as large as a
 *  person's. */
export function EntityTile(props: { name: string; color?: string; children: JSX.Element }) {
  return (
    <span
      aria-hidden="true"
      class="flex size-16 shrink-0 items-center justify-center rounded-orb-lg text-orb-xl font-semibold text-orb-text"
      style={{ 'background-color': props.color ?? nameColor(props.name) }}
    >
      {props.children}
    </span>
  );
}

/** The whole page before its first answer: the places its parts will take. */
export function EntityLoading(props: { label: string; round?: boolean }) {
  return (
    <div role="status" aria-label={props.label}>
      <div class="mb-orb-6 flex items-center gap-orb-4">
        <Skeleton
          class={`size-16 shrink-0 ${props.round ? 'rounded-orb-full' : 'rounded-orb-lg'}`}
        />
        <div class="flex flex-col gap-orb-2">
          <Skeleton class="h-6 w-44" />
          <Skeleton class="h-4 w-32" />
        </div>
      </div>
      <Skeleton class="mb-orb-3 h-4 w-24" />
      <Skeleton class="h-36 w-full" />
    </div>
  );
}
