// The per-board last-synced watermark (offline UX): the last durable
// snapshot each open board merged, written by the board route's engine
// effect, read by the sync status chip through the board header's
// seam. Its own module — not lib/offline-state — and kept OUT of the
// chip's own imports: the chip rides the playground registry into every
// route's initial bundle (tags, search), and only board surfaces
// consume the watermark, so only board code imports this module (#149).
//
// The watermarks survive a reload (#149): offline is exactly when a
// reload happens, and the chip's "Synced HH:MM" must survive it. Only
// ids and timestamps go to disk — never board content — the same
// posture as the dashboard's `orb-recent-boards` list. On the server
// (no localStorage) and under blocked or corrupt storage everything
// degrades to a bare chip that re-stamps on the board's next durable
// merge — the try/catch IS the guard, there is no isServer branch.

type Watermark = { revision: number; at: number };

const STORAGE_KEY = 'orb-board-watermarks';

/** boardId → watermark. Bounded by the open-board set (a handful of
 *  entries); storage keeps the 20 most recently opened boards. */
let watermarks = new Map<string, Watermark>();

const listeners = new Set<(boardId: string) => void>();

try {
  // The stored format IS Map's entry format — construct straight from it.
  // A missing key reads as null, which degrades to the bare map below.
  watermarks = new Map(JSON.parse(localStorage.getItem(STORAGE_KEY) as string));
} catch {
  // Server, blocked storage, or corrupt JSON — start bare, re-stamp live.
}

export function markBoardSynced(boardId: string, revision: number): void {
  const prev = watermarks.get(boardId);
  // Same revision → same state; only a NEW revision is a sync event.
  if (prev && prev.revision >= revision) return;
  watermarks.set(boardId, { revision, at: Date.now() });
  try {
    // Cap at 20, newest-opened kept: Map iteration is insertion order, so
    // among equal-ms stamps the later insertion wins.
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...watermarks].slice(-20)));
  } catch {
    // Blocked storage — the stamp just won't survive a reload.
  }
  for (const listener of listeners) listener(boardId);
}

/** The watermark for one board, or null when it never synced. */
export function boardWatermark(boardId: string): Watermark | null {
  return watermarks.get(boardId) ?? null;
}

/** The board header's seam wiring: this board's stamp plus a
 *  board-scoped change subscription, in the shape SyncStatusChip's
 *  `watermark` prop expects (#149). The stamp reads the map directly —
 *  a missing or malformed `at` is falsy, and the chip's bare "Synced"
 *  face is exactly the degradation it already handles. */
export function watermarkSeam(boardId: string): {
  at: () => number | null | undefined;
  onChange: (listener: () => void) => () => void;
} {
  return {
    at: () => watermarks.get(boardId)?.at,
    onChange(listener) {
      const scoped = (changed: string) => changed === boardId && listener();
      listeners.add(scoped);
      return () => listeners.delete(scoped);
    },
  };
}
