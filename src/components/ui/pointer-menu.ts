// The menu that opens where the pointer is: a right-click on a card or a
// message, a click on a web link. Whoever has actions asks here; the frame
// draws one menu for all of them (PointerMenuHost).
import { createSignal } from 'solid-js';

import type { MenuItem } from './Popover';

/** An action, or a group that opens in place of the list it is in. */
export type PointerItem = Pick<MenuItem, 'label' | 'checked' | 'danger' | 'disabled'> & {
  onSelect?: () => void;
  items?: () => readonly PointerItem[];
  /** Choosing it leaves the menu open, to choose more. */
  keepOpen?: boolean;
};

export type PointerMenu = {
  x: number;
  y: number;
  /** Names the menu for a screen reader. */
  label: string;
  /** A web address the menu is about, shown above the items. */
  link?: string;
  items: () => readonly PointerItem[];
  /** What it is about; marked while the menu is open. */
  about?: HTMLElement | null;
  /** Has the focus again afterwards. */
  from?: HTMLElement | null;
};
type Ask = Omit<PointerMenu, 'x' | 'y'>;

const [pointerMenu, setPointerMenu] = createSignal<PointerMenu | null>(null, { ownedWrite: true });
export { pointerMenu };

export const closePointerMenu = () => setPointerMenu(null);

/** Where the browser's own menu is the useful one. */
const NATIVE =
  'a[href], img, video, audio, iframe, input, textarea, select, [contenteditable="true"]';

const selected = () => !!window.getSelection()?.toString();
/** On a Mac a right-click selects the word under it before we hear of it, so
 *  what counts is what was selected when the button went down. */
let selectedBefore = false;
export const notePress = () => {
  selectedBefore = selected();
};

/** On `contextmenu`. Leaves the event alone where the browser knows better:
 *  on links, pictures, text boxes and selected text, with Shift, and for a
 *  finger, which has `openOnHold`. */
export function openOnRightClick(event: MouseEvent, menu: Ask): void {
  const target = event.target as HTMLElement;
  if (event.defaultPrevented || (event.shiftKey && event.button === 2)) return;
  if ((event as PointerEvent).pointerType === 'touch' || target.closest(NATIVE)) return;
  const byPointer = event.button === 2 || event.ctrlKey;
  if (byPointer ? selectedBefore : selected()) return;
  if (menu.items().length === 0) return;
  event.preventDefault();
  if (byPointer) window.getSelection()?.removeAllRanges();
  setPointerMenu({ ...menu, x: event.clientX, y: event.clientY });
}

/** From a button: under it, and back to it afterwards. */
export function openBelow(button: HTMLElement, menu: Ask): void {
  const box = button.getBoundingClientRect();
  setPointerMenu({ ...menu, from: button, x: box.left, y: box.bottom + 4 });
}

const HOLD_MS = 450;
const HOLD_SLIP = 10;

/** The same menu for a finger that rests on `row`. Answers with the way to stop. */
export function openOnHold(row: HTMLElement, menu: () => Ask): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start = { x: 0, y: 0 };
  let opened = false;
  const down = (event: TouchEvent) => {
    clearTimeout(timer);
    opened = false;
    const finger = event.touches[0];
    if (event.touches.length !== 1 || !finger) return;
    if ((event.target as HTMLElement).closest(NATIVE)) return;
    start = { x: finger.clientX, y: finger.clientY };
    timer = setTimeout(() => {
      const ask = menu();
      if (ask.items().length === 0) return;
      opened = true;
      setPointerMenu({ ...ask, ...start });
    }, HOLD_MS);
  };
  const move = (event: TouchEvent) => {
    const finger = event.touches[0];
    if (!finger) return;
    // It scrolls.
    if (Math.hypot(finger.clientX - start.x, finger.clientY - start.y) > HOLD_SLIP)
      clearTimeout(timer);
  };
  const up = (event: TouchEvent) => {
    clearTimeout(timer);
    // Letting go is not a tap on what is under the finger.
    if (opened && event.cancelable) event.preventDefault();
  };
  // Android would select the word.
  const native = (event: MouseEvent) => {
    if ((event as PointerEvent).pointerType === 'touch' && opened) event.preventDefault();
  };
  row.addEventListener('touchstart', down, { passive: true });
  row.addEventListener('touchmove', move, { passive: true });
  row.addEventListener('touchend', up);
  row.addEventListener('touchcancel', up);
  row.addEventListener('contextmenu', native);
  return () => {
    clearTimeout(timer);
    row.removeEventListener('touchstart', down);
    row.removeEventListener('touchmove', move);
    row.removeEventListener('touchend', up);
    row.removeEventListener('touchcancel', up);
    row.removeEventListener('contextmenu', native);
  };
}

/** A web address someone wrote: ask before leaving, instead of taking the page
 *  away. Ctrl, Cmd and the middle button open a tab at once, as everywhere. */
export function openOnLink(event: MouseEvent): void {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
    return;
  const link = (event.target as HTMLElement).closest?.<HTMLAnchorElement>('a[href]');
  if (!link?.closest('.prose-card, [data-web-link]') || link.closest('[contenteditable="true"]'))
    return;
  if (!/^https?:$/.test(link.protocol) || link.host === window.location.host) return;
  event.preventDefault();
  event.stopPropagation();
  // From the keyboard there is no pointer: below the link then.
  const box = link.getBoundingClientRect();
  const { href } = link;
  setPointerMenu({
    x: event.detail === 0 ? box.left : event.clientX,
    y: event.detail === 0 ? box.bottom + 4 : event.clientY,
    label: 'This link',
    link: href,
    from: link,
    items: () => [
      { label: 'Open in a new tab', onSelect: () => openTab(href) },
      { label: 'Copy link', onSelect: () => void copyText(href, 'Link copied.') },
    ],
  });
}

export const openTab = (href: string) => window.open(href, '_blank', 'noopener,noreferrer');

export async function copyText(text: string, done: string): Promise<void> {
  // First of all: Safari copies only while the press is being handled. A
  // blocked clipboard shows the text, so that it can be copied by hand.
  const copied = await navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
  const { showToast } = await import('../../lib/toasts');
  showToast(copied ? { message: done } : { message: text, tone: 'plain' });
}
