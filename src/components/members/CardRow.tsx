// A card in a list outside its board: number, title, where it is, how urgent.
// The same row on Home, a person's page and a team's.
import { Show } from 'solid-js';

import { PriorityPill } from '../PriorityPill';
import { FOCUS } from '../ui/styles';

export function CardRow(props: {
  id: string;
  href: string;
  number: number | null;
  title: string;
  where: string;
  priority: string | null;
}) {
  return (
    <li data-scroll-item={props.id}>
      <a
        href={props.href}
        class={[
          'grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-baseline gap-x-orb-2 rounded-[inherit] px-orb-4 py-orb-2 hover:bg-orb-bg-2',
          FOCUS,
        ]}
      >
        <span class="text-orb-sm tabular-nums text-orb-text-3">
          {props.number ? `#${props.number}` : ''}
        </span>
        <span class="min-w-0">
          <span class="line-clamp-2 text-orb-base text-orb-text">{props.title}</span>
          <span class="block truncate text-orb-sm text-orb-text-2">{props.where}</span>
        </span>
        <Show when={props.priority}>
          {(priority) => (
            <span class="self-center">
              <PriorityPill priority={priority()} />
            </span>
          )}
        </Show>
      </a>
    </li>
  );
}
