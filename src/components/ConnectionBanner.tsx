// The app-wide connection banner — a passive chip, never a modal, never
// blocking editing (the offline UX contract: the outbox makes offline
// edits safe, so the banner says "changes will sync", not "you can't").
// Reads the COMBINED connectivity signal (lib/offline-state, card #147):
// browser events + realtime socket state + the on-demand heartbeat. The
// browser's "online" alone lies on captive portals; `degraded` is that
// lie caught — the network is up enough for the OS but not for us.
import { Show, createSignal, onSettled } from 'solid-js';

import { connectivity, onConnectivityChange } from '../lib/offline-state';

export function ConnectionBanner() {
  const [status, setStatus] = createSignal(connectivity());

  // The cleanup is RETURNED, not registered with onCleanup — inside
  // onSettled that call is forbidden and would throw mid-settle.
  onSettled(() => {
    const off = onConnectivityChange(() => setStatus(connectivity()));
    return off;
  });

  // Lie-fi is a work-in-progress state, so its dot breathes; offline is
  // settled and still. Same chip otherwise — the message carries the
  // difference, the palette doesn't (ADR-16's rationed semantics).
  const degraded = () => status() === 'degraded';

  return (
    <Show when={status() !== 'online'}>
      <div
        role="status"
        class="fixed bottom-4 left-4 z-[55] flex items-center gap-2 rounded-full bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white shadow-lg dark:bg-neutral-100 dark:text-neutral-900"
      >
        <span class={['h-1.5 w-1.5 rounded-full bg-amber-400', { 'animate-pulse': degraded() }]} />
        {degraded()
          ? 'Weak connection — changes will sync when it improves'
          : 'Offline — changes will sync when you reconnect'}
      </div>
    </Show>
  );
}
