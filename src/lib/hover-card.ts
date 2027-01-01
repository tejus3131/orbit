// When the card over a person, team, tag, card, board or message opens and
// closes, on every page. One set of listeners on the document finds what the
// pointer or the focus is on by its data attribute, so whoever draws a name
// only has to say whose it is.
import { createSignal, onCleanup } from 'solid-js';

import { boardIn, panelOf } from './nav/panel';

export type HoverKind = 'user' | 'card' | 'tag' | 'team' | 'board' | 'message' | 'comment' | 'link';

export type HoverTarget = {
  kind: HoverKind;
  id: string;
  /** Where a `#12` was written: numbers count per board. */
  boardId?: string;
  chip: HTMLElement;
  /** Where the chip was when it was found. */
  rect: DOMRect;
};

/** A pass over a name on the way elsewhere opens nothing. */
export const OPEN_MS = 300;
/** Long enough on a name to start reading, so the card opens complete. */
const READ_MS = 100;
/** Time to reach the card across the gap, or another name on the way. */
export const LEAVE_MS = 250;

// Two attributes also mark whole rows: a card on its board (which shows itself
// already) and a comment in its thread.
const SELECTOR =
  '[data-user-id], [data-card-ref], [data-card-id]:not([data-card]), [data-tag-id], [data-team-id], ' +
  '[data-board-id], [data-message-id], [data-comment-id]:not(li), ' +
  // Web links on a card and in a description; a message shows them below itself.
  'a[data-web-link], .prose-card:not(.orb-bubble) a[href^="http"]';
// In a list you choose from, a card would cover the next choice. What is
// outside an open dialog cannot be reached, so nothing opens from inside one.
const QUIET = '[role="menu"], [role="listbox"], dialog, [data-hover-card]';

/** What `node` belongs to, if it is something with a card. */
export function hoverTarget(node: EventTarget | null): HoverTarget | null {
  const chip = (node as HTMLElement | null)?.closest?.<HTMLElement>(SELECTOR);
  if (!chip || chip.closest(QUIET)) return null;
  const of = (kind: HoverKind, name: string): HoverTarget | null => {
    const id = chip.getAttribute(`data-${name}`);
    return id ? { kind, id, chip, rect: chip.getBoundingClientRect() } : null;
  };
  const found =
    of('message', 'message-id') ??
    of('comment', 'comment-id') ??
    of('user', 'user-id') ??
    of('tag', 'tag-id') ??
    of('card', 'card-id') ??
    of('team', 'team-id') ??
    of('board', 'board-id');
  if (found) return found;
  const link = chip as HTMLAnchorElement;
  if (link.href && /^https?:/.test(link.href) && !link.closest('[contenteditable="true"]'))
    return link.host === window.location.host
      ? null
      : { kind: 'link', id: link.href, chip, rect: chip.getBoundingClientRect() };
  const cited = of('card', 'card-ref');
  if (!cited) return null;
  const { pathname, search } = window.location;
  const panel = chip.closest('.orb-panel') ? panelOf(pathname, search)?.boardId : null;
  const boardId = panel ?? boardIn(pathname);
  return boardId ? { ...cited, boardId } : null;
}

const same = (a: HoverTarget | null, b: HoverTarget | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.kind === b.kind &&
    a.id === b.id &&
    a.rect.top === b.rect.top &&
    a.rect.left === b.rect.left);

type Point = { x: number; y: number };

const on = (target: HoverTarget | null | undefined, { x, y }: Point) =>
  !!target &&
  x >= target.rect.left &&
  x <= target.rect.right &&
  y >= target.rect.top &&
  y <= target.rect.bottom;

/** Whether `at` lies between where the pointer left the name and the near edge
 *  of the card: on its way there, however slanted. */
export function onTheWay(from: Point, at: Point, card: DOMRect): boolean {
  const below = card.top >= from.y;
  const edge = below ? card.top : card.bottom;
  const length = edge - from.y;
  const part = length === 0 ? 1 : (at.y - from.y) / length;
  if (part < 0 || part > 1) return false;
  const left = from.x + (card.left - from.x) * part;
  const right = from.x + (card.right - from.x) * part;
  // A little room, so that a first step to the side still counts.
  return at.x >= left - 8 && at.x <= right + 8;
}

/** `onAim`: the pointer rests on something whose card may open next. */
export function createHoverCard(onAim?: (target: HoverTarget) => void) {
  const [hover, setHover] = createSignal<HoverTarget | null>(null, { ownedWrite: true });
  const [byKeyboard, setByKeyboard] = createSignal(false, { ownedWrite: true });
  let card: HTMLElement | null = null;
  let shown: HoverTarget | null = null;
  let keyboard = false;
  /** What had the focus when a card opened for it. */
  let seat: HTMLElement | null = null;
  /** The last place of the pointer on the name. */
  let left: Point = { x: 0, y: 0 };
  /** Where the timer is heading, while one runs. */
  let aim: { to: HoverTarget | null; timers: ReturnType<typeof setTimeout>[] } | null = null;
  /** Browser hints taken off while the card says the same and more. */
  let hints: [HTMLElement, string][] = [];

  const rest = () => {
    aim?.timers.forEach(clearTimeout);
    aim = null;
  };
  /** In use: text in it is selected, or the focus is in it. */
  const held = () => {
    if (!card) return false;
    const selection = document.getSelection();
    return (
      card.contains(document.activeElement) ||
      (!!selection && !selection.isCollapsed && card.contains(selection.anchorNode))
    );
  };
  const show = (to: HoverTarget | null, focus = false) => {
    rest();
    for (const [element, title] of hints) if (!element.title) element.title = title;
    hints = [];
    if (to) {
      const around = to.chip.closest<HTMLElement>('[title]');
      hints = [
        ...(around ? [around] : []),
        ...to.chip.querySelectorAll<HTMLElement>('[title]'),
      ].map((element) => [element, element.title]);
      for (const [element] of hints) element.removeAttribute('title');
    }
    shown = to;
    keyboard = focus;
    setByKeyboard(focus);
    setHover(to);
    follow(!!to);
  };
  const head = (to: HoverTarget | null, ms: number, focus = false) => {
    if (same(to, shown)) return rest();
    if (aim && same(to, aim.to)) return;
    rest();
    const timers = [
      setTimeout(() => {
        rest();
        if (!held()) show(to, focus);
      }, ms),
    ];
    if (to && onAim) timers.push(setTimeout(() => onAim(to), READ_MS));
    aim = { to, timers };
  };

  const onOver = (event: PointerEvent) => {
    // A finger opens the thing itself; a drag points at nothing.
    if (event.pointerType === 'touch' || event.buttons) return;
    const target = hoverTarget(event.target);
    if (!target) return;
    left = { x: event.clientX, y: event.clientY };
    follow(true);
    head(target, OPEN_MS);
  };
  const onMove = (event: PointerEvent) => {
    if (event.buttons) return;
    const at = { x: event.clientX, y: event.clientY };
    if (shown && on(shown, at)) {
      left = at;
      rest();
    } else if (card?.contains(event.target as Node)) rest();
    else if (aim?.to && on(aim.to, at)) return;
    else if (keyboard) return;
    else {
      // Every step towards the card starts its time to get there again.
      if (shown && card && onTheWay(left, at, card.getBoundingClientRect())) rest();
      head(null, LEAVE_MS);
    }
  };
  const onLeave = () => {
    if (!keyboard) head(null, LEAVE_MS);
  };
  // The name moved from under its card.
  const onScroll = (event: Event) => {
    if (!shown) return rest();
    if (card?.contains(event.target as Node)) return;
    const now = shown.chip.getBoundingClientRect();
    if (now.top !== shown.rect.top || now.left !== shown.rect.left) show(null);
  };
  let following = false;
  /** The listeners that only matter while a card is open or about to. */
  function follow(start: boolean) {
    if (start === following) return;
    following = start;
    const change = start ? 'addEventListener' : 'removeEventListener';
    document[change]('pointermove', onMove as EventListener);
    document.documentElement[change]('pointerleave', onLeave);
    document[change]('scroll', onScroll, true);
  }

  // Only a step with Tab opens a card: a dialog that gives the focus back, or
  // a click, is not someone looking at a name.
  let tabbed = false;
  /** Where the focus goes back to. */
  const home = () =>
    keyboard ? seat : (shown?.chip.closest<HTMLElement>('a[href], button, [tabindex]') ?? null);
  const onPress = (event: PointerEvent) => {
    tabbed = false;
    if (!card?.contains(event.target as Node)) show(null);
  };
  const onFocusIn = (event: FocusEvent) => {
    if (card?.contains(event.target as Node)) return rest();
    const focused = event.target as HTMLElement;
    // A row that is one link names its thing inside.
    const target = tabbed
      ? (hoverTarget(focused) ??
        (focused.matches('a[href]') ? hoverTarget(focused.querySelector(SELECTOR)) : null))
      : null;
    if (target) {
      seat = focused;
      head(target, OPEN_MS, true);
    } else if (keyboard || aim?.to || card?.contains(event.relatedTarget as Node | null))
      head(null, LEAVE_MS);
  };
  const onFocusOut = (event: FocusEvent) => {
    // To nowhere, or on to something `onFocusIn` answers for.
    if (!event.relatedTarget && keyboard) head(null, LEAVE_MS);
  };
  const onKey = (event: KeyboardEvent) => {
    tabbed = event.key === 'Tab';
    if (event.key === 'Escape' && (shown || aim)) {
      const inside = card?.contains(document.activeElement);
      // Opened by the pointer it is only in passing: Escape still reaches the
      // panel under it.
      if (inside || keyboard) event.stopPropagation();
      const back = home();
      show(null);
      if (inside) back?.focus();
      return;
    }
    if (event.key === 'ArrowDown' && keyboard && shown && document.activeElement === seat) {
      event.preventDefault();
      card?.querySelector<HTMLElement>('a[href], button')?.focus();
      return;
    }
    if (event.key === 'Tab' && shown && card?.contains(document.activeElement)) {
      // The card sits at the end of the page, but belongs after its name.
      const controls = card.querySelectorAll<HTMLElement>('a[href], button');
      const edge = controls[event.shiftKey ? 0 : controls.length - 1];
      if (document.activeElement !== edge) return;
      if (event.shiftKey) event.preventDefault();
      home()?.focus();
      return;
    }
    // A chip in text is a link without an address of its own.
    const chip = event.target as HTMLElement;
    if (event.key === 'Enter' && chip.matches?.('span[role="link"]')) chip.click();
  };

  document.addEventListener('pointerover', onOver as EventListener);
  document.addEventListener('pointerdown', onPress as EventListener, true);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  document.addEventListener('keydown', onKey, true);
  onCleanup(() => {
    rest();
    follow(false);
    document.removeEventListener('pointerover', onOver as EventListener);
    document.removeEventListener('pointerdown', onPress as EventListener, true);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
    document.removeEventListener('keydown', onKey, true);
  });

  return {
    hover,
    byKeyboard,
    close: () => show(null),
    cardRef: (element: HTMLElement) => {
      card = element;
    },
  };
}
