// Popover and Menu on the native `popover` attribute: the browser gives the
// top layer, outside-click and Esc. We only place it by its button and, for
// a menu, move focus with the arrow keys.
import type { JSX } from '@solidjs/web';
import { For, Show, createUniqueId } from 'solid-js';

import { buttonClass, type ButtonSize, type ButtonVariant } from './Button';
import { Icon } from './Icon';
import type { IconName } from './icon-paths';

const GAP = 4;

/** Below the button, or above when there is no room; always on screen. */
export function place(button: HTMLElement, popup: HTMLElement): void {
  const anchor = button.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = popup;
  const below = anchor.bottom + GAP;
  const above = anchor.top - GAP - height;
  const flip = below + height > window.innerHeight && above >= 0;
  const left = Math.max(GAP, Math.min(anchor.left, window.innerWidth - width - GAP));
  popup.style.top = `${flip ? above : below}px`;
  popup.style.left = `${left}px`;
  popup.style.transformOrigin = flip ? 'bottom left' : 'top left';
}

export const POPUP =
  'orb-popup fixed inset-auto m-0 rounded-orb-md border border-orb-line bg-orb-surface-2 text-orb-text shadow-orb-2';

type TriggerProps = {
  /** What the button shows. */
  button: JSX.Element;
  /** Accessible name, when the button is only an icon. */
  label?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
};

export function Popover(props: TriggerProps & { children: JSX.Element }) {
  const id = createUniqueId();
  let button!: HTMLButtonElement;
  return (
    <>
      <button
        ref={button}
        type="button"
        popovertarget={id}
        aria-label={props.label}
        class={buttonClass(props.variant ?? 'secondary', props.size)}
      >
        {props.button}
      </button>
      <div
        id={id}
        popover="auto"
        class={[POPUP, 'w-64 p-orb-3 text-orb-md']}
        onToggle={(event) => {
          if (event.currentTarget.matches(':popover-open')) place(button, event.currentTarget);
        }}
      >
        {props.children}
      </div>
    </>
  );
}

export type MenuItem = {
  label: string;
  icon?: IconName;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

const STEP: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

function moveFocus(menu: HTMLElement, key: string): boolean {
  const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
  if (items.length === 0) return false;
  const at = items.indexOf(document.activeElement as HTMLButtonElement);
  let next: number;
  if (key === 'Home') next = 0;
  else if (key === 'End') next = items.length - 1;
  else if (key in STEP) next = at < 0 ? 0 : (at + STEP[key]! + items.length) % items.length;
  else return false;
  items[next]!.focus();
  return true;
}

export function Menu(props: TriggerProps & { items: readonly MenuItem[] }) {
  const id = createUniqueId();
  let button!: HTMLButtonElement;
  let menu!: HTMLDivElement;
  const choose = (item: MenuItem) => {
    menu.hidePopover?.();
    button.focus();
    item.onSelect();
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        popovertarget={id}
        aria-haspopup="menu"
        aria-label={props.label}
        class={buttonClass(props.variant ?? 'secondary', props.size)}
      >
        {props.button}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        class={[POPUP, 'min-w-48 p-orb-1']}
        onToggle={() => {
          if (!menu.matches(':popover-open')) return;
          place(button, menu);
          moveFocus(menu, 'Home');
        }}
        onKeyDown={(event) => {
          if (moveFocus(menu, event.key)) event.preventDefault();
          if (event.key === 'Tab') menu.hidePopover?.();
        }}
      >
        <For each={props.items}>
          {(item) => (
            <button
              type="button"
              role="menuitem"
              tabindex={-1}
              disabled={item.disabled}
              onClick={() => choose(item)}
              class={[
                'flex h-(--orb-control-md) w-full items-center gap-orb-2 rounded-orb-sm px-orb-2 text-left text-orb-md outline-none',
                'hover:bg-orb-bg-2 focus-visible:bg-orb-sel disabled:opacity-50 pointer-coarse:min-h-11',
                item.danger ? 'text-orb-danger' : 'text-orb-text',
              ]}
            >
              <Show when={item.icon}>{(name) => <Icon name={name()} />}</Show>
              <span class="flex-1">{item.label}</span>
              <Show when={item.shortcut}>
                <kbd class="font-orb text-orb-xs text-orb-text-3">{item.shortcut}</kbd>
              </Show>
            </button>
          )}
        </For>
      </div>
    </>
  );
}
