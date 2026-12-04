// The beforeunload guard (#146): warn only when closing the tab would
// actually LOSE work — pending ops exist AND the durable outbox is
// unavailable (the in-memory fallback dies with the tab). When the
// queue is durable a reload replays card ops on the next boot, so no
// warning: closing the tab offline is exactly what #144 made safe.
import { isServer } from '@solidjs/web';

import { outboxIsDurable } from './outbox-store';
import { pendingOpCount } from './sync';

/** The decision, pure so tests pin it: pending work AND no durable copy. */
export function shouldWarnOnUnload(pending: number, durable: boolean): boolean {
  return pending > 0 && !durable;
}

/** Install the app-wide beforeunload listener (client only). Returns
 * the remove function for teardown. */
export function installUnloadGuard(): () => void {
  if (isServer || typeof addEventListener !== 'function') return () => {};
  const handler = (event: BeforeUnloadEvent) => {
    if (!shouldWarnOnUnload(pendingOpCount(), outboxIsDurable())) return;
    // The standard contract: preventDefault (Firefox) plus a truthy
    // returnValue (Chrome's legacy check) makes the browser show its
    // own leave prompt. No custom text — the browser's copy is trusted.
    event.preventDefault();
    event.returnValue = true;
  };
  addEventListener('beforeunload', handler);
  return () => removeEventListener('beforeunload', handler);
}
