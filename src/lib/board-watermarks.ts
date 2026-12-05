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

/** boardId → { revision, at } — bounded by the open-board set (a
 *  handful of entries). */
const watermarks = new Map<string, { revision: number; at: number }>();

const watermarkListeners = new Set<(boardId: string) => void>();

try {
  for (const [boardId, wm] of JSON.parse(localStorage.getItem('orb-board-watermarks') ?? '[]') as [
    string,
    { revision: number; at: number },
  ][])
    if (wm && typeof wm.revision === 'number') watermarks.set(boardId, wm);
} catch {
  // Server, blocked storage, or corrupt JSON — start bare, re-stamp live.
}

export function markBoardSynced(boardId: string, revision: number): void {
  const prev = watermarks.get(boardId);
  // Same revision → same state; only a NEW revision is a sync event.
  if (prev && prev.revision >= revision) return;
  watermarks.set(boardId, { revision, at: Date.now() });
  try {
    // Oldest-first, keep the newest 20; among equal-ms stamps the later
    // insertion (the more recently opened board) wins.
    localStorage.setItem(
      'orb-board-watermarks',
      JSON.stringify([...watermarks.entries()].sort(([, a], [, b]) => a.at - b.at).slice(-20)),
    );
  } catch {
    // Blocked storage — the stamp just won't survive a reload.
  }
  for (const listener of watermarkListeners) listener(boardId);
}

/** The watermark for one board, or null when it never synced. */
export function boardWatermark(boardId: string): { revision: number; at: number } | null {
  return watermarks.get(boardId) ?? null;
}

export function onWatermarkChange(listener: (boardId: string) => void): () => void {
  watermarkListeners.add(listener);
  return () => watermarkListeners.delete(listener);
}
