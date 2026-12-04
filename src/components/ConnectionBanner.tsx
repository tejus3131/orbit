// The app-wide connection banner — a passive chip, never a modal, never
// blocking editing (the offline UX contract: the outbox makes offline
// edits safe, so the banner says "changes will sync", not "you can't").
// Reads the COMBINED connectivity signal (lib/offline-state, card #147):
// browser events + realtime socket state + the on-demand heartbeat. The
// browser's "online" alone lies on captive portals; `degraded` is that
// lie caught — the network is up enough for the OS but not for us.
//
// #146: the banner also says what offline MEANS for the work — the
// queued count from the engine registry (lib/sync, one number across
// every live engine), so "changes will sync" became "3 changes will
// sync". The count, not the verdict, is the user's actual question.
import { Show, createSignal, onSettled } from 'solid-js';

import { connectivity, onConnectivityChange } from '../lib/offline-state';
import { onPendingOpCountChange, pendingOpCount } from '../lib/sync';

export function ConnectionBanner() {
  const [status, setStatus] = createSignal(connectivity());
  const [pending, setPending] = createSignal(pendingOpCount());

  // The cleanups are RETURNED, not registered with onCleanup — inside
  // onSettled that call is forbidden and would throw mid-settle.
  onSettled(() => {
    const offStatus = onConnectivityChange(() => setStatus(connectivity()));
    const offPending = onPendingOpCountChange(() => setPending(pendingOpCount()));
    return () => {
      offStatus();
      offPending();
    };
  });

  // Lie-fi is a work-in-progress state, so its dot breathes; offline is
  // settled and still. Same chip otherwise — the message carries the
  // difference, the palette doesn't (ADR-16's rationed semantics).
  const degraded = () => status() === 'degraded';

  // The queued work, in the user's words: "changes" alone when the queue
  // is empty, the count the moment it isn't.
  const message = () => {
    const n = pending();
    const work = n === 0 ? 'changes' : `${n} ${n === 1 ? 'change' : 'changes'}`;
    return degraded()
      ? `Weak connection — ${work} will sync when it improves`
      : `Offline — ${work} will sync when you reconnect`;
  };

  return (
    <Show when={status() !== 'online'}>
      <div
        role="status"
        class="fixed bottom-4 left-4 z-[55] flex items-center gap-2 rounded-full bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white shadow-lg dark:bg-neutral-100 dark:text-neutral-900"
      >
        <span class={['h-1.5 w-1.5 rounded-full bg-amber-400', { 'animate-pulse': degraded() }]} />
        {message()}
      </div>
    </Show>
  );
}
