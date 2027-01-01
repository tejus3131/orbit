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
  /** A quiet line under the label. */
  hint?: string;
  /** For a menu that chooses one of several: this is the one. */
  checked?: boolean;
  icon?: IconName;
  /** In the icon's place: a picture. */
  lead?: () => JSX.Element;
  /** A line above it: another kind of thing starts here. */
  apart?: boolean;
  /** Something new is there. */
  fresh?: boolean;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  /** It leads to a page: a real link, so a new tab works too. */
  href?: string;
  onSelect: () => void;
};

const STEP: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

/** One line of a menu. */
export const MENU_ROW = [
  'flex min-h-(--orb-control-md) w-full items-center gap-orb-2 rounded-orb-sm px-orb-2 text-left text-orb-md outline-none',
  'hover:bg-orb-sel focus-visible:bg-orb-sel disabled:opacity-50 pointer-coarse:min-h-11',
].join(' ');

export function moveFocus(menu: HTMLElement, key: string): boolean {
  const items = [...menu.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)')];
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

/** What each menu button offers, so that a right-click on its row can offer the
 *  same (under-pointer.ts). A row without a button can be here itself. */
export const menusOfButtons = new WeakMap<Element, () => readonly MenuItem[]>();

function MenuWords(props: { item: MenuItem }) {
  return (
    <>
      <Show when={props.item.icon}>{(name) => <Icon name={name()} />}</Show>
      {props.item.lead?.()}
      <span class="min-w-0 flex-1 truncate">
        {props.item.label}
        <Show when={props.item.hint}>
          <span class="block pb-orb-1 text-orb-sm text-orb-text-2">{props.item.hint}</span>
        </Show>
      </span>
      <Show when={props.item.fresh}>
        <span class="size-2 shrink-0 rounded-orb-full bg-orb-accent-strong">
          <span class="sr-only">, something new</span>
        </span>
      </Show>
      <Show when={props.item.checked}>
        <Icon name="check" />
      </Show>
      <Show when={props.item.shortcut}>
        <kbd class="font-orb text-orb-xs text-orb-text-3">{props.item.shortcut}</kbd>
      </Show>
    </>
  );
}

export function Menu(
  props: TriggerProps & {
    items: readonly MenuItem[];
    /** Words above and below the items. */
    title?: string;
    note?: string;
    /** The button takes the width it is given, its words at the left. */
    wide?: boolean;
  },
) {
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
        ref={(el) => {
          button = el;
          menusOfButtons.set(el, () => props.items);
        }}
        type="button"
        popovertarget={id}
        aria-haspopup="menu"
        aria-label={props.label}
        class={[
          buttonClass(props.variant ?? 'secondary', props.size),
          { 'w-full justify-start! gap-orb-2!': !!props.wide },
        ]}
      >
        {props.button}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        class={[POPUP, 'max-w-72 min-w-48 p-orb-1']}
        onToggle={() => {
          if (!menu.matches(':popover-open')) return;
          if (props.wide) menu.style.minWidth = `${button.offsetWidth}px`;
          place(button, menu);
          moveFocus(menu, 'Home');
        }}
        onKeyDown={(event) => {
          if (moveFocus(menu, event.key)) event.preventDefault();
          if (event.key === 'Tab') menu.hidePopover?.();
        }}
      >
        <Show when={props.title}>
          <p class="px-orb-2 py-orb-1 text-orb-sm text-orb-text-2">{props.title}</p>
        </Show>
        <For each={props.items}>
          {(item) => (
            <>
              <Show when={item.apart}>
                <hr class="mx-orb-2 my-orb-1 border-orb-line" />
              </Show>
              <Show
                when={item.href}
                fallback={
                  <button
                    type="button"
                    role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                    aria-checked={
                      item.checked === undefined ? undefined : item.checked ? 'true' : 'false'
                    }
                    tabindex={-1}
                    disabled={item.disabled}
                    onClick={() => choose(item)}
                    class={[MENU_ROW, item.danger ? 'text-orb-danger' : 'text-orb-text']}
                  >
                    <MenuWords item={item} />
                  </button>
                }
              >
                {(href) => (
                  <a
                    role="menuitem"
                    href={href()}
                    tabindex={-1}
                    onClick={() => {
                      menu.hidePopover?.();
                      button.focus();
                    }}
                    class={[MENU_ROW, 'text-orb-text']}
                  >
                    <MenuWords item={item} />
                  </a>
                )}
              </Show>
            </>
          )}
        </For>
        <Show when={props.note}>
          <p class="px-orb-2 py-orb-1 text-orb-sm text-orb-text-2">{props.note}</p>
        </Show>
      </div>
    </>
  );
}
