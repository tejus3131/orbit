// Windowed card columns (card #139, perf rule 10 — unbounded lists
// virtualize): a column with a hundred cards renders a window around the
// scroll position, not the world. The math here is pure and pinned by
// tests; BoardColumn owns the scroll listener, the measured height
// estimate and the spacers that keep the scroll geometry stable.
//
// The window deliberately disengages for drags (BoardColumn): the drag
// machinery — indexAt, the FLIP pass, the ghost slots — measures and
// animates the full list, and a drag is short. Windowing accelerates
// idle browsing and the cold paint of long boards, which is where the
// cost lived.

/** Columns at or above this many cards render windowed. Low enough to
 *  catch real hoarders, high enough that every existing board (and the
 *  seeded test fixtures) keeps the exact full render. */
export const WINDOW_THRESHOLD = 40;

/** Cards rendered when a column mounts, before any scroll or
 *  measurement — the same on the server (SSR) and the client's first
 *  paint, so hydration never disagrees. */
export const WINDOW_SIZE = 32;

/** Cards rendered beyond the visible range on each side, so slow
 *  scrolling never exposes an unpainted edge. */
export const WINDOW_OVERSCAN = 8;

/** The height estimate (px) until the first rendered cards are measured
 *  — the fallback height the ghost placeholders already assume. */
export const CARD_ESTIMATE_PX = 76;

/** The flex gap between cards (gap-2) — rides the estimate so spacer
 *  heights match the real row pitch. */
export const CARD_GAP_PX = 8;

/** Clamp a raw window to the list: start never negative or past the
 *  end, end never before start or past the count. A list that shrank
 *  under an open window (cards moved away) clamps cleanly instead of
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
): [number, number] {
  const row = Math.max(1, estimate);
  const start = Math.max(0, Math.floor(scrollTop / row) - WINDOW_OVERSCAN);
  const visible = Math.ceil(clientHeight / row) + WINDOW_OVERSCAN * 2;
  return [start, start + visible];
}
