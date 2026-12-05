// #150 — the reconnect catch-up: "changes since revision N" instead of
// waiting for the drift poll. A tab that slept (or lost its wire) while
// writes landed elsewhere comes back stale; today its next durable word
// is the 20s poll (or the join grace on a reconnect). On the drainer's
// own wakes — the connectivity flip and the visibility flip — this asks
// the server ONE question first: the board's current revision
// (migration 0032's cursor, the getBoardRevision RPC the #274 audit
// named). Equal to the view's cursor means instant-correct, zero fetch;
// a difference triggers the existing snapshot fetch (the engine's
// revision-gated refresh), which lands through the same merge path the
// live stream uses. No new channel, no new queue; the poll stays as the
// backstop and join-refresh keeps its missed-echo grace.
//
// The check is scoped to the surface that mounts it: it asks about ONE
// board id and, when stale, fetches only that board's snapshot — the
// #126 zero-snapshot guarantee holds for the scoped viewer (a ws-B
// viewer's reconnect never fetches ws-A snapshots).
import { onCleanup } from 'solid-js';
import { isServer } from '@solidjs/web';

import { connectivity, onConnectivityChange } from './offline-state';

/**
 * On every wake (a connectivity flip that lands online, a return to a
 * visible tab), compare the surface's revision cursor with the server's
 * and refresh only on a difference. Best-effort: a failed ask or a dead
 * refresh degrades to the drift poll exactly as before this module.
 */
export function catchUpOnWake(options: {
  /** The surface's id — the board the catch-up may ask about. */
  key: () => string;
  /** The view's merged revision cursor (the same watermark the
   *  last-synced chip reads). */
  revision: () => number;
  /** The server's current revision for `key` — the O(1) staleness ask.
   *  Null (RLS hides the cursor row) has no honest answer: the drift
   *  poll owns that flip (a viewer whose access was revoked while
   *  asleep must not fetch on a guess). */
  serverRevision: (key: string) => Promise<number | null>;
  /** The existing snapshot fetch, triggered only when stale. */
  refresh: () => Promise<void>;
}): void {
  if (isServer) return;

  // A connectivity flip and a visibility flip can land together: one
  // ask in flight, at most one rerun after it settles.
  let checking = false;
  let rerun = false;

  const check = async (): Promise<void> => {
    if (checking) {
      rerun = true;
      return;
    }
    checking = true;
    try {
      const id = options.key();
      if (!id || connectivity() !== 'online') return;
      const server = await options.serverRevision(id);
      if (server === null || server === options.revision()) return;
      await options.refresh();
    } catch {
      // The poll is the backstop — a failed catch-up is the old behavior.
    } finally {
      checking = false;
      if (rerun) {
        rerun = false;
        void check();
      }
    }
  };

  const stopListening = onConnectivityChange(() => {
    // Any verdict that lands online counts — degraded → online is a
    // lie-fi recovery that may have missed writes too.
    if (connectivity() === 'online') void check();
  });
  const onVisible = () => {
    if (document.visibilityState === 'visible') void check();
  };
  document.addEventListener('visibilitychange', onVisible);
  onCleanup(() => {
    stopListening();
    document.removeEventListener('visibilitychange', onVisible);
  });
}
