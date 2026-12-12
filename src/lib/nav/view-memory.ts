// Scroll is part of the history step (ADR-0036): back and refresh return to
// where each area was. An area declares itself with `data-scroll-area="name"`;
// items inside it may carry `data-scroll-item="id"`, and the position is then
// kept as that item plus an offset, which survives content changing above it.
import { currentEntry, onLeaveEntry } from './history';

type Position = { top: number; left: number; item?: string; offset?: number };
type View = Record<string, Position>;

const KEY = 'orb-view:';
const RESTORE_MS = 4000;

function load(entry: string): View {
  try {
    return JSON.parse(sessionStorage.getItem(KEY + entry) ?? '{}') as View;
  } catch {
    return {};
  }
}

function save(entry: string, view: View): void {
  try {
    sessionStorage.setItem(KEY + entry, JSON.stringify(view));
  } catch {
    // blocked or full storage: back just lands at the top
  }
}

const items = (area: Element) => area.querySelectorAll<HTMLElement>('[data-scroll-item]');

export function positionOf(area: HTMLElement): Position {
  const position: Position = { top: area.scrollTop, left: area.scrollLeft };
  if (area.scrollTop === 0) return position;
  const edge = area.getBoundingClientRect().top;
  for (const item of items(area)) {
    const box = item.getBoundingClientRect();
    if (box.bottom <= edge) continue;
    position.item = item.dataset.scrollItem;
    position.offset = box.top - edge;
    break;
  }
  return position;
}

/** True when the area now shows the position (as far as its content allows). */
export function applyPosition(area: HTMLElement, position: Position): boolean {
  area.scrollLeft = position.left;
  const item = position.item
    ? [...items(area)].find((el) => el.dataset.scrollItem === position.item)
    : undefined;
  if (item) {
    const delta = item.getBoundingClientRect().top - area.getBoundingClientRect().top;
    area.scrollTop += delta - (position.offset ?? 0);
    return true;
  }
  area.scrollTop = position.top;
  return (
    Math.abs(area.scrollTop - position.top) < 2 && Math.abs(area.scrollLeft - position.left) < 2
  );
}

let cancelRestore: (() => void) | null = null;

/** Put the current entry's areas back, as their content arrives. A person who
 *  starts scrolling or typing is left where they are. */
export function restoreView(): void {
  cancelRestore?.();
  const entry = currentEntry()?.orbEntry;
  if (!entry) return;
  const pending = new Map(Object.entries(load(entry)));
  if (pending.size === 0) return;
  const started = Date.now();
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.removeEventListener(type, stop, true);
    }
    cancelRestore = null;
  };
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(type, stop, true);
  }
  const step = () => {
    for (const [name, position] of pending) {
      const area = document.querySelector<HTMLElement>(`[data-scroll-area="${CSS.escape(name)}"]`);
      if (area && applyPosition(area, position)) pending.delete(name);
    }
    if (pending.size === 0 || Date.now() - started > RESTORE_MS) return stop();
    frame = requestAnimationFrame(step);
  };
  cancelRestore = stop;
  frame = requestAnimationFrame(step);
}

/** Every area as it stands, for an entry about to be left. An area that was
 *  not scrolled on this step (the board behind a card) is kept too. */
function saveAll(): void {
  const entry = currentEntry()?.orbEntry;
  if (!entry || cancelRestore) return;
  const view = load(entry);
  for (const area of document.querySelectorAll<HTMLElement>('[data-scroll-area]')) {
    view[area.dataset.scrollArea!] = positionOf(area);
  }
  save(entry, view);
}

/** Remember scrolling as it happens, and restore on back, forward and refresh. */
export function installViewMemory(): () => void {
  const onScroll = (event: Event) => {
    const area = event.target as HTMLElement;
    const name = area?.dataset?.scrollArea;
    const entry = currentEntry()?.orbEntry;
    // While restoring, the positions moving are ours, not the person's.
    if (!name || !entry || cancelRestore) return;
    save(entry, { ...load(entry), [name]: positionOf(area) });
  };
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('popstate', restoreView);
  window.addEventListener('pagehide', saveAll);
  const forget = onLeaveEntry(saveAll);
  restoreView();
  return () => {
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('popstate', restoreView);
    window.removeEventListener('pagehide', saveAll);
    forget();
    cancelRestore?.();
  };
}
