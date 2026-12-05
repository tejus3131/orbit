// The board panels' lazy seams (card #138): the card drawer, chat and
// settings ship as their own chunks, so the board's first paint never
// parses their code (perf rule 9 — code-split panels, don't append to
// the route). The modules keep their named exports (tests import them
// directly); lazy() needs a default, so the import resolves one. Open
// paths stay flash-free: the same module promises lazy() awaits are
// prefetched on idle when a board mounts (perf rule 12 — warm what the
// user is about to see), so a warm open never shows an empty panel.
import { lazy } from 'solid-js';

export const CardDrawer = lazy(() =>
  import('../CardDrawer').then((m) => ({ default: m.CardDrawer })),
);
export const BoardChat = lazy(() => import('../BoardChat').then((m) => ({ default: m.BoardChat })));
export const BoardSettings = lazy(() =>
  import('../BoardSettings').then((m) => ({ default: m.BoardSettings })),
);

/** Idle prefetch of every panel chunk — called once per board mount. */
export function prefetchBoardPanels(): void {
  const warm = () => {
    void import('../CardDrawer');
    void import('../BoardChat');
    void import('../BoardSettings');
  };
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(warm, { timeout: 4000 });
  } else {
    setTimeout(warm, 0);
  }
}
