// The Background Sync half of the outbox drain (#145). The drainer's own
// wakes (app start, reconnect, focus, the backoff timer) all live in the
// page — and a backgrounded tab throttles its timers, so a parked write
// can sit until the user happens to come back. Background Sync hands the
// wake to the browser: a one-off tag the browser re-fires when
// connectivity returns, even with the tab's timers throttled. The SW's
// sync event only forwards a message to a live window — the queue stays
// page code, drained by the ONE drainer that already owns it (no new
// queue, no new channel); a tag that fires with no window open is
// harmless, because the next app load's start drain covers the queue.
import { isServer } from '@solidjs/web';

/** The one tag the app registers — sw.ts's sync handler matches it
 *  exactly. */
export const OUTBOX_SYNC_TAG = 'orbit-outbox-drain';

/** The message the SW's sync event sends a live window (sw.ts). */
export type OutboxSyncMessage = { type: 'orbit-drain-outbox' };

/** Background Sync exists in this browser (Chromium; Safari and Firefox
 *  ship no SyncManager — there, the page-side wakes are the whole
 *  story, exactly as before this module). */
export function backgroundSyncSupported(): boolean {
  return !isServer && typeof window !== 'undefined' && 'SyncManager' in window;
}

/** The one-off tag registration surface (lib.dom predates SyncManager
 *  in this repo's TS lib — the shape is stable, the type missing). */
type SyncManagerLike = { register(tag: string): Promise<void> };

/** Register the outbox's one-off sync tag. Best-effort and idempotent
 *  (a re-register replaces the pending tag, never duplicates): an
 *  unsupported browser, a denied permission and a transient
 *  registration failure all degrade to the page-side wakes. */
export async function registerOutboxSync(): Promise<void> {
  if (!backgroundSyncSupported()) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const sync = (registration as unknown as { sync?: SyncManagerLike }).sync;
    if (!sync) return;
    await sync.register(OUTBOX_SYNC_TAG);
  } catch {
    // The drainer's own wakes still cover the drain — never crash for this.
  }
}
