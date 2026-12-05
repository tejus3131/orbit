// The windowed-list hook (card #139, perf rule 10) — its own module so
// the surfaces that window a list (chat, drawer timeline, search) pull it
// from a lazy chunk while the pure window math in lib/windowed-list.ts
// stays shared with the card columns' static import. One definition of a
// window; two entry points.

import { isServer } from '@solidjs/web';
import { createEffect, createMemo, createSignal, onCleanup } from 'solid-js';

import {
  LIST_WINDOW_OVERSCAN,
  LIST_WINDOW_SIZE,
  LIST_WINDOW_THRESHOLD,
  windowForScroll,
  windowRange,
} from './windowed-list';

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
