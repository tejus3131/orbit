// Windowed lists (card #139, perf rule 10 — unbounded lists virtualize):
// the shared window math and a small Solid hook for the render-only
// surfaces whose rows would otherwise paint the world (chat messages,
// the card's activity timeline, search hits). The card columns keep
// their own module (components/board/windowed-cards.ts) — its drag
// machinery disengages the window in ways a plain list never needs —
// but the pure math lives HERE, so there is one definition of a window;
// the column module re-exports it.
//
// The model is the column's: rows render from an estimate-based window
// around the scroll position, spacers stand in for the off-window rows
// so the scroll geometry stays honest, and the estimate is refined from
// the rows actually on screen after each window move. Variable-height
// rows (markdown bubbles) drift inside a page of scroll — the same
// tradeoff the columns make, bounded by the overscan.

import { isServer } from '@solidjs/web';
import { createEffect, createMemo, createSignal, onCleanup } from 'solid-js';

/** Lists at or above this many rows render windowed. Below it the list
 *  paints in full, exactly as before — every existing surface (and the
 *  seeded test fixtures) keeps its exact full render. */
export const LIST_WINDOW_THRESHOLD = 60;

/** Rows rendered when a windowed list mounts, before any scroll — the
 *  same on the server (SSR) and the client's first paint, so hydration
 *  never disagrees. */
export const LIST_WINDOW_SIZE = 40;

/** Rows rendered beyond the visible range on each side, so a fast
 *  scroll never exposes an unpainted edge on variable-height rows. */
export const LIST_WINDOW_OVERSCAN = 12;

/** The window math's default overscan — the card columns' value, kept
 *  for the columns' re-export (their tests pin it). */
export const DEFAULT_OVERSCAN = 8;

/** Clamp a raw window to the list: start never negative or past the
 *  end, end never before start or past the count. A list that shrank
 *  under an open window (rows moved away) clamps cleanly instead of
 *  slicing out of range. */
export function windowRange(
  count: number,
  win: readonly [number, number],
): { start: number; end: number } {
  const start = Math.min(Math.max(0, win[0]), count);
  const end = Math.min(Math.max(start, win[1]), count);
  return { start, end };
}

/** The window a scroll position asks for: one estimate-height step per
 *  row, the visible range plus the overscan on both sides. */
export function windowForScroll(
  scrollTop: number,
  clientHeight: number,
  estimate: number,
  overscan: number = DEFAULT_OVERSCAN,
): [number, number] {
  const row = Math.max(1, estimate);
  const start = Math.max(0, Math.floor(scrollTop / row) - overscan);
  const visible = Math.ceil(clientHeight / row) + overscan * 2;
  return [start, start + visible];
}

/** Window a render-only list. Returns the rows to paint (a full list
 *  below the threshold — the caller cannot tell the difference) and the
 *  scroll handler that moves the window. `list` is the element the rows
 *  actually render into: the window math needs the list's offset inside
 *  the scroll container (the chat's load-earlier button, the drawer's
 *  title and description all sit above their lists — a raw scrollTop
 *  would open the window past the rows the reader is looking at). */
export function createWindowList<T>(opts: {
  rows: () => readonly T[];
  /** The scroll container — a page-scroll list passes the scrolling
   *  document element. */
  viewport: () => HTMLElement | null;
  /** The list element inside the viewport (the <ul>/<ol> itself). */
  list: () => HTMLElement | null;
  /** The height estimate (px) until the first rendered rows are
   *  measured; `gap` rides it so spacer heights match the real pitch. */
  estimate: number;
  gap: number;
  /** Selector the estimate refinement measures — the rows' own
   *  attribute, so only the rendered window's rows are read. */
  rowSelector: string;
  threshold?: number;
  size?: number;
  overscan?: number;
  /** Extra disengage conditions (the columns' drag rule has no
   *  equivalent here today; kept for symmetry). */
  enabled?: () => boolean;
  /** Scroll events ride the document (page-scroll lists — search). */
  documentScroll?: boolean;
}) {
  const threshold = opts.threshold ?? LIST_WINDOW_THRESHOLD;
  const size = opts.size ?? LIST_WINDOW_SIZE;
  const overscan = opts.overscan ?? LIST_WINDOW_OVERSCAN;
  let estimate = opts.estimate;

  const [win, setWin] = createSignal<[number, number]>([0, size]);
  const windowed = () => opts.rows().length > threshold && (opts.enabled?.() ?? true);

  const rendered = createMemo(() => {
    const rows = opts.rows();
    if (!windowed()) return { start: 0, end: rows.length, slice: rows };
    const { start, end } = windowRange(rows.length, win());
    return { start, end, slice: rows.slice(start, end) };
  });

  const onScroll = () => {
    const el = opts.viewport();
    if (!el || !windowed()) return;
    // The list's offset inside the scroller (title, description, the
    // load-earlier affordance) — the scroll position that indexes ROWS
    // is the scroll past the list's top edge, not past the scroller's.
    // offsetTop is relative to the nearest positioned ancestor, so the
    // rects do it: one layout read per window move, windowed lists only.
    const listEl = opts.list();
    let top = 0;
    if (listEl) {
      top = Math.max(
        0,
        listEl.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop,
      );
    }
    const [start, end] = windowForScroll(el.scrollTop - top, el.clientHeight, estimate, overscan);
    setWin((prev) => (start === prev[0] && end === prev[1] ? prev : [start, end]));
  };

  if (opts.documentScroll) {
    // Page-scroll lists: the scroll event fires on the document, not on
    // any element the component owns.
    if (!isServer) {
      document.addEventListener('scroll', onScroll, { passive: true });
      onCleanup(() => document.removeEventListener('scroll', onScroll));
    }
  }

  // Refine the estimate from the rows actually on screen — the same
  // refinement the columns run, so the spacers track the real row pitch
  // after the first paint.
  createEffect(
    () => [rendered().start, rendered().end, windowed()] as const,
    () => {
      const listEl = opts.list();
      if (!listEl) return;
      const rows = listEl.querySelectorAll<HTMLElement>(opts.rowSelector);
      if (rows.length === 0) return;
      let total = 0;
      for (const row of rows) total += row.offsetHeight;
      const avg = total / rows.length;
      if (avg <= 0) return; // unmeasurable rows (jsdom, display:none) — keep the estimate
      estimate = avg + opts.gap;
    },
  );

  return { rendered, onScroll };
}
