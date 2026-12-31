// One row of the left pane. The current page is grey with an accent bar and
// aria-current: never colour alone.
import { useLocation } from '@solidjs/router';
import { Show } from 'solid-js';
import type { JSX } from '@solidjs/web';

import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-paths';

export function NavItem(props: {
  href: string;
  icon?: IconName;
  label: string;
  /** The address that makes this the current row (defaults to `href`). */
  match?: string;
  count?: number;
  children?: JSX.Element;
}) {
  const location = useLocation();
  const current = () => location.pathname === (props.match ?? props.href.split('?')[0]);
  return (
    <li>
      <a
        href={props.href}
        aria-current={current() ? 'page' : undefined}
        class={[
          'flex min-h-8 items-center gap-orb-2 rounded-orb-sm border-l-2 px-orb-2 text-orb-md pointer-coarse:min-h-11',
          current()
            ? 'border-orb-accent-strong bg-orb-sel font-medium text-orb-text'
            : 'border-transparent text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text',
        ]}
      >
        <Show when={props.icon}>{(icon) => <Icon name={icon()} />}</Show>
        <span class="min-w-0 flex-1 truncate">{props.label}</span>
        <Show when={props.count}>
          <span class="rounded-orb-full bg-orb-accent px-1.5 text-orb-xs font-medium text-orb-on-accent tabular-nums">
            {props.count}
            <span class="sr-only"> unread</span>
          </span>
        </Show>
        {props.children}
      </a>
    </li>
  );
}
