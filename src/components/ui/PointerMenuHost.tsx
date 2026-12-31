// Draws the menu at the pointer (pointer-menu.ts). Not `popover="auto"`: that
// one closes again when the button that opened it is let go.
import { useLocation } from '@solidjs/router';
import { For, Show, createEffect, createMemo, createSignal, flush, onCleanup } from 'solid-js';

import { Icon } from './Icon';
import {
  closePointerMenu,
  notePress,
  openOnLink,
  pointerMenu,
  type PointerItem,
  type PointerMenu,
} from './pointer-menu';
import { MENU_ROW, POPUP, moveFocus } from './Popover';

const EDGE = 4;

export default function PointerMenuHost() {
  const location = useLocation();
  let box!: HTMLDivElement;
  /** The group that is open, by its name. */
  const [group, setGroup] = createSignal<string | null>(null);

  /** What was in it stays while it leaves, and the focus with it. */
  const shown = createMemo<PointerMenu | null>((was) => pointerMenu() ?? was ?? null);
  const items = createMemo<readonly PointerItem[]>(() => {
    const all = shown()?.items() ?? [];
    const open = group();
    return open === null ? all : (all.find((item) => item.label === open)?.items?.() ?? all);
  });

  const put = () => {
    const menu = pointerMenu();
    if (!menu) return;
    const { offsetWidth: width, offsetHeight: height } = box;
    const left = Math.min(menu.x, window.innerWidth - width - EDGE);
    const top = Math.min(menu.y, window.innerHeight - height - EDGE);
    box.style.left = `${Math.max(EDGE, left)}px`;
    box.style.top = `${Math.max(EDGE, top)}px`;
  };

  createEffect(
    () => pointerMenu(),
    (menu) => {
      if (!menu) return;
      setGroup(null);
      box.showPopover?.();
      put();
      moveFocus(box, 'Home');
      menu.about?.setAttribute('data-menu-open', '');
      const outside = (event: Event) => {
        if (!box.contains(event.target as Node)) closePointerMenu();
      };
      document.addEventListener('pointerdown', outside, true);
      // A scroll closes it when what it is about leaves its place, not when one
      // that was already over is only now reported.
      const about = menu.about ?? menu.from;
      const spot = () => {
        const at = about?.getBoundingClientRect();
        return at ? at.left + at.top : 0;
      };
      const was = spot();
      const scrolled = () => {
        if (Math.abs(spot() - was) > 4) closePointerMenu();
      };
      document.addEventListener('scroll', scrolled, true);
      window.addEventListener('blur', closePointerMenu);
      window.addEventListener('resize', closePointerMenu);
      return () => {
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('scroll', scrolled, true);
        window.removeEventListener('blur', closePointerMenu);
        window.removeEventListener('resize', closePointerMenu);
        menu.about?.removeAttribute('data-menu-open');
        const had = box.contains(document.activeElement);
        box.hidePopover?.();
        if (had && menu.from?.isConnected) menu.from.focus({ preventScroll: true });
      };
    },
  );
  createEffect(
    () => group(),
    () => {
      put();
      moveFocus(box, 'Home');
    },
    { defer: true },
  );
  createEffect(
    () => location.pathname + location.search,
    () => {
      closePointerMenu();
    },
    { defer: true },
  );

  // Every web link in written text and on cards, wherever it is drawn.
  document.addEventListener('click', openOnLink, true);
  document.addEventListener('pointerdown', notePress, true);
  onCleanup(() => {
    document.removeEventListener('click', openOnLink, true);
    document.removeEventListener('pointerdown', notePress, true);
  });

  const choose = (item: PointerItem) => {
    if (item.items) return setGroup(item.label);
    if (!item.keepOpen) {
      closePointerMenu();
      // Closed for good, so that the focus an action sets is the last word.
      flush();
    }
    item.onSelect?.();
  };

  return (
    <div
      ref={box}
      popover="manual"
      role="menu"
      data-pointer-menu
      aria-label={group() ?? shown()?.label}
      class={[POPUP, 'max-h-96 max-w-72 min-w-48 overflow-y-auto p-orb-1']}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        const back = group() !== null && (event.key === 'ArrowLeft' || event.key === 'Escape');
        if (back) setGroup(null);
        else if (event.key === 'Escape' || event.key === 'Tab') closePointerMenu();
        else if (event.key === 'ArrowRight')
          (document.activeElement as HTMLElement).dataset.group &&
            (document.activeElement as HTMLElement).click();
        else if (!moveFocus(box, event.key)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <Show when={shown()?.link}>
        {(link) => (
          <p class="px-orb-2 py-orb-1 text-orb-sm break-all text-orb-text-2 line-clamp-3">
            {link()}
          </p>
        )}
      </Show>
      <Show when={group()}>
        {(name) => (
          <button
            type="button"
            role="menuitem"
            tabindex={-1}
            aria-label={`Back from ${name()}`}
            class={[MENU_ROW, 'font-medium text-orb-text-2']}
            onClick={() => setGroup(null)}
          >
            <Icon name="caret-left" />
            {name()}
          </button>
        )}
      </Show>
      <For each={items()} keyed={false}>
        {(item) => (
          <button
            type="button"
            role={item().checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={
              item().checked === undefined ? undefined : item().checked ? 'true' : 'false'
            }
            aria-haspopup={item().items ? 'menu' : undefined}
            data-group={item().items ? '' : undefined}
            tabindex={-1}
            disabled={item().disabled}
            class={[MENU_ROW, item().danger ? 'text-orb-danger' : 'text-orb-text']}
            onClick={() => choose(item())}
          >
            <span class="min-w-0 flex-1 truncate">{item().label}</span>
            <Show when={item().checked}>
              <Icon name="check" />
            </Show>
            <Show when={item().items}>
              <Icon name="caret-right" />
            </Show>
          </button>
        )}
      </For>
    </div>
  );
}
