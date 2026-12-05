// Windowed lists (card #139, perf rule 10 — unbounded lists virtualize):
// the shared window math — one definition of a window. The render-only
// surfaces (chat messages, the card's activity timeline, search hits)
// drive it through the hook in lib/create-window-list.ts (its own lazy
// module — perf rule 9, this module rides the card columns' static
// import); the card columns keep their own module
// (components/board/windowed-cards.ts) — its drag machinery disengages
// the window in ways a plain list never needs — but its pure functions
// re-export from HERE.
//
// The model is the columns': rows render from an estimate-based window
// around the scroll position, spacers stand in for the off-window rows
// so the scroll geometry stays honest, and the estimate is refined from
// the rows actually on screen after each window move. Variable-height
// rows (markdown bubbles) drift inside a page of scroll — the same
// tradeoff the columns make, bounded by the overscan.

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
