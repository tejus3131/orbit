// Draws the menu at the pointer (pointer-menu.ts). Not `popover="auto"`: that
// one closes again when the button that opened it is let go. A group opens beside
// its line when the pointer rests on it; where there is no room for two, or no
// pointer, it opens in place of the list.
import { useLocation } from '@solidjs/router';
import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  flush,
  onCleanup,
  untrack,
} from 'solid-js';

import { menuItemName } from '../../lib/menu-item-name';
import { track } from '../../lib/telemetry';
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
/** Long enough to pass over a line on the way to another. */
const REST_MS = 90;
/** Time to reach the group on a slant, over the lines between. */
const LEAVE_MS = 280;
const BOX = [POPUP, 'max-h-96 max-w-72 min-w-48 overflow-y-auto p-orb-1'];

const hasRoomBeside = () => !!window.matchMedia?.('(hover: hover) and (min-width: 640px)').matches;

function Rows(props: {
  items: readonly PointerItem[];
  open: string | null;
  onChoose: (item: PointerItem) => void;
  onRest?: (item: PointerItem) => void;
}) {
  return (
    <For each={props.items} keyed={false}>
      {(item) => (
        <>
          <Show when={item().apart}>
            <hr class="mx-orb-2 my-orb-1 border-orb-line" />
          </Show>
          <button
            type="button"
            role={item().checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={
              item().checked === undefined ? undefined : item().checked ? 'true' : 'false'
            }
            aria-haspopup={item().items ? 'menu' : undefined}
            aria-expanded={
              item().items ? (props.open === item().label ? 'true' : 'false') : undefined
            }
            data-group={item().items ? item().label : undefined}
            tabindex={-1}
            disabled={item().disabled}
            class={[
              MENU_ROW,
              item().danger ? 'text-orb-danger' : 'text-orb-text',
              { 'bg-orb-sel': !!item().items && props.open === item().label },
            ]}
            onClick={() => props.onChoose(item())}
            onPointerEnter={(event) => {
              if (event.pointerType !== 'touch') props.onRest?.(item());
            }}
          >
            <span class="min-w-0 flex-1 truncate">{item().label}</span>
            <Show when={item().checked}>
              <Icon name="check" />
            </Show>
            <Show when={item().items}>
              <Icon name="caret-right" />
            </Show>
          </button>
        </>
      )}
    </For>
  );
}

export default function PointerMenuHost(props: {
  /** A right-click that nothing else has answered. */
  onUnanswered?: (event: MouseEvent) => void;
}) {
  const location = useLocation();
  let home!: HTMLDivElement;
  let box!: HTMLDivElement;
  let side!: HTMLDivElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Opened by a key or a click, a group takes the focus; by resting it does not. */
  let takesFocus = false;
  /** The group that is open, by its name. */
  const [group, setGroup] = createSignal<string | null>(null);
  const [beside, setBeside] = createSignal(false);

  /** What was in it stays while it leaves, and the focus with it. */
  const shown = createMemo<PointerMenu | null>((was) => pointerMenu() ?? was ?? null);
  const all = createMemo<readonly PointerItem[]>(() => shown()?.items() ?? []);
  /** Stays while it leaves, too. */
  const inGroup = createMemo<readonly PointerItem[]>((was) => {
    const open = group();
    if (open === null) return was ?? [];
    return (
      all()
        .find((item) => item.label === open)
        ?.items?.() ?? []
    );
  });
  const instead = () => group() !== null && !beside();

  const put = () => {
    const menu = untrack(pointerMenu);
    if (!menu) return;
    const { offsetWidth: width, offsetHeight: height } = box;
    const left = Math.min(menu.x, window.innerWidth - width - EDGE);
    const top = Math.min(menu.y, window.innerHeight - height - EDGE);
    box.style.left = `${Math.max(EDGE, left)}px`;
    box.style.top = `${Math.max(EDGE, top)}px`;
  };
  const lineOf = (name: string) =>
    [...box.querySelectorAll<HTMLElement>('[data-group]')].find((it) => it.dataset.group === name);
  const putBeside = (name: string) => {
    const line = lineOf(name)?.getBoundingClientRect();
    if (!line) return;
    const list = box.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = side;
    const right = list.right - 2;
    const fits = right + width + EDGE <= window.innerWidth;
    side.style.left = `${Math.max(EDGE, fits ? right : list.left - width + 2)}px`;
    const top = Math.min(line.top - EDGE, window.innerHeight - height - EDGE);
    side.style.top = `${Math.max(EDGE, top)}px`;
  };

  const openGroup = (name: string | null, focus: boolean) => {
    clearTimeout(timer);
    takesFocus = focus;
    // Rested on first, then clicked or stepped into.
    if (name !== null && name === group() && focus) moveFocus(side, 'Home');
    setGroup(name);
  };
  /** Back to the list, on the line it came from. */
  const leaveGroup = () => {
    const name = group();
    openGroup(null, false);
    flush();
    if (name) lineOf(name)?.focus();
  };

  createEffect(
    () => pointerMenu(),
    (menu) => {
      if (!menu) return;
      setGroup(null);
      setBeside(hasRoomBeside());
      // Outside an open dialog nothing can be clicked.
      const dialog = menu.about?.closest('dialog') ?? menu.from?.closest('dialog');
      const place = dialog?.open ? dialog : home;
      if (box.parentElement !== place) place.append(box, side);
      box.showPopover?.();
      put();
      moveFocus(box, 'Home');
      menu.about?.setAttribute('data-menu-open', '');
      const outside = (event: Event) => {
        const at = event.target as Node;
        if (!box.contains(at) && !side.contains(at)) closePointerMenu();
      };
      document.addEventListener('pointerdown', outside, true);
      // Whoever scrolls is done with it. A list that moves by itself, because a
      // message came, is no reason to take the menu away.
      document.addEventListener('wheel', outside, { capture: true, passive: true });
      document.addEventListener('touchmove', outside, { capture: true, passive: true });
      window.addEventListener('blur', closePointerMenu);
      window.addEventListener('resize', closePointerMenu);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('wheel', outside, true);
        document.removeEventListener('touchmove', outside, true);
        window.removeEventListener('blur', closePointerMenu);
        window.removeEventListener('resize', closePointerMenu);
        menu.about?.removeAttribute('data-menu-open');
        const had = [box, side].some((it) => it.contains(document.activeElement));
        side.hidePopover?.();
        box.hidePopover?.();
        // A dialog takes what is in it along when it goes.
        if (box.parentElement !== home) home.append(box, side);
        if (had && menu.from?.isConnected) menu.from.focus({ preventScroll: true });
      };
    },
  );
  createEffect(
    () => group(),
    (name) => {
      if (!untrack(beside)) {
        put();
        moveFocus(box, 'Home');
        return;
      }
      if (name === null) {
        side.hidePopover?.();
        return;
      }
      side.showPopover?.();
      putBeside(name);
      if (takesFocus) moveFocus(side, 'Home');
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
  const unanswered = (event: MouseEvent) => props.onUnanswered?.(event);
  // On the window: whoever has a menu of its own has answered by then.
  window.addEventListener('contextmenu', unanswered);
  onCleanup(() => {
    document.removeEventListener('click', openOnLink, true);
    document.removeEventListener('pointerdown', notePress, true);
    window.removeEventListener('contextmenu', unanswered);
  });

  /** `within`: the group it is in. What a group lists can be people's words. */
  const choose = (item: PointerItem, within: string | null = null) => {
    if (item.items) return openGroup(item.label, true);
    const menu = shown();
    if (menu)
      track('menu_used', {
        on: menu.on,
        item: menuItemName(within ?? item.label),
        how: menu.how,
      });
    if (!item.keepOpen) {
      closePointerMenu();
      // Closed for good, so that the focus an action sets is the last word.
      flush();
    }
    item.onSelect?.();
  };
  const rest = (item: PointerItem) => {
    clearTimeout(timer);
    if (!beside()) return;
    const next = item.items ? item.label : null;
    if (next === group()) return;
    timer = setTimeout(() => openGroup(next, false), group() === null ? REST_MS : LEAVE_MS);
  };
  const onKey = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const { key } = event;
    const inSide = event.currentTarget === side;
    const line = document.activeElement as HTMLElement;
    if (group() !== null && (key === 'ArrowLeft' || key === 'Escape') && (inSide || instead()))
      leaveGroup();
    else if (key === 'Escape' || key === 'Tab') closePointerMenu();
    else if (key === 'ArrowRight') {
      if (line.dataset.group) openGroup(line.dataset.group, true);
    } else if (!moveFocus(event.currentTarget, key)) return;
    else if (!inSide && beside()) openGroup(null, false);
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div ref={home} class="contents">
      <div
        ref={box}
        popover="manual"
        role="menu"
        data-pointer-menu
        aria-label={(instead() ? group() : null) ?? shown()?.label}
        class={BOX}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={onKey}
      >
        <Show when={shown()?.link}>
          {(link) => (
            <p class="px-orb-2 py-orb-1 text-orb-sm break-all text-orb-text-2 line-clamp-3">
              {link()}
            </p>
          )}
        </Show>
        <Show when={instead() && group()}>
          {(name) => (
            <button
              type="button"
              role="menuitem"
              tabindex={-1}
              aria-label={`Back from ${name()}`}
              class={[MENU_ROW, 'font-medium text-orb-text-2']}
              onClick={leaveGroup}
            >
              <Icon name="caret-left" />
              {name()}
            </button>
          )}
        </Show>
        <Rows
          items={instead() ? inGroup() : all()}
          open={beside() ? group() : null}
          onChoose={(item) => choose(item, instead() ? group() : null)}
          onRest={rest}
        />
      </div>
      <div
        ref={side}
        popover="manual"
        role="menu"
        data-pointer-submenu
        aria-label={group() ?? undefined}
        class={BOX}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={onKey}
        onPointerEnter={() => clearTimeout(timer)}
      >
        <Rows
          items={beside() ? inGroup() : []}
          open={null}
          onChoose={(item) => choose(item, group())}
        />
      </div>
    </div>
  );
}
