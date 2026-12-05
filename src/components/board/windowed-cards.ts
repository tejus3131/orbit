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
 *  scrolling never exposes an unpainted edge. (The value lives in
 *  lib/windowed-list.ts as DEFAULT_OVERSCAN — the shared math.) */
export const WINDOW_OVERSCAN = 8;

/** The height estimate (px) until the first rendered cards are measured
 *  — the fallback height the ghost placeholders already assume. */
export const CARD_ESTIMATE_PX = 76;

/** The flex gap between cards (gap-2) — rides the estimate so spacer
 *  heights match the real row pitch. */
export const CARD_GAP_PX = 8;

// The window math itself lives in lib/windowed-list.ts (card #139) —
// one definition of a window, shared with the chat/timeline/search
// lists; the column constants above stay card-specific here.
export { windowForScroll, windowRange } from '../../lib/windowed-list';
