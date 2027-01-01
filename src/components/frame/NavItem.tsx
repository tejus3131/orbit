// One row of the left pane. The current page is grey with an accent bar and
// aria-current: never colour alone.
import { useLocation } from '@solidjs/router';
import { Show } from 'solid-js';
import type { JSX } from '@solidjs/web';

import { Icon } from '../ui/Icon';
import { menusOfButtons, type MenuItem } from '../ui/Popover';
import type { IconName } from '../ui/icon-paths';

export function NavItem(props: {
  href: string;
  icon?: IconName;
  /** In the icon's place: a picture. */
  lead?: JSX.Element;
  label: string;
  /** The address that makes this the current row (defaults to `href`). */
  match?: string;
  count?: number;
  /** Something new that does not ask for me: heavier, without a number. */
  fresh?: boolean;
  /** What a right-click offers. */
  menu?: () => readonly MenuItem[];
  children?: JSX.Element;
}) {
  const location = useLocation();
  const current = () => location.pathname === (props.match ?? props.href.split('?')[0]);
  return (
    <li
      ref={(el) => {
        const { menu } = props;
        if (menu) menusOfButtons.set(el, menu);
      }}
    >
      <a
        href={props.href}
        aria-current={current() ? 'page' : undefined}
        class={[
          'flex min-h-8 items-center gap-orb-2 rounded-orb-sm border-l-2 px-orb-2 text-orb-md pointer-coarse:min-h-11',
          { 'font-semibold text-orb-text!': !!props.fresh },
          current()
            ? 'border-orb-accent-strong bg-orb-sel font-medium text-orb-text'
            : 'border-transparent text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text',
        ]}
      >
        <Show when={props.icon}>{(icon) => <Icon name={icon()} />}</Show>
        {props.lead}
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
