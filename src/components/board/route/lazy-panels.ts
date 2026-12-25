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
export const NewCardDialog = lazy(() =>
  import('../NewCardDialog').then((m) => ({ default: m.NewCardDialog })),
);
// The detail hover card (mentions/#citations): a hover-only display
// panel — never in the first paint, so it rides the same chunk
// discipline (card #289's route-chunk budget) with the same idle
// prefetch keeping hovers flash-free.
export const DetailHoverCard = lazy(() =>
  import('../DetailHoverCard').then((m) => ({ default: m.DetailHoverCard })),
);
// The side panel shell itself (backdrop, tabs, resize handle): it
// renders nothing until a panel opens, so its wrapper rides a lazy
// chunk too — the route chunk carries the wiring, not the panel chrome.
export const SidePanel = lazy(() => import('./SidePanel').then((m) => ({ default: m.SidePanel })));
// The chat panel's notification-preference menu: rendered only while
// the chat panel is open.
export const ChatPrefMenu = lazy(() =>
  import('../ChatPrefMenu').then((m) => ({ default: m.ChatPrefMenu })),
);
// The failed-write toast stack: empty until the engine reports a
// failed op — a failure-path surface, never the first paint.
export const FailureToasts = lazy(() =>
  import('../FailureToasts').then((m) => ({ default: m.FailureToasts })),
);

/** Idle prefetch of every panel chunk — called once per board mount. */
export function prefetchBoardPanels(): void {
  const warm = () => {
    void import('../CardDrawer');
    void import('../BoardChat');
    void import('../BoardSettings');
    void import('../NewCardDialog');
    void import('../DetailHoverCard');
    void import('./SidePanel');
    void import('../ChatPrefMenu');
    void import('../FailureToasts');
  };
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(warm, { timeout: 4000 });
  } else {
    setTimeout(warm, 0);
  }
}
