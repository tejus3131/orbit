// The app-wide connection banner — a passive chip, never a modal. Offline
// is read-only (ADR-0026) and the chip says so; on a weak connection
// editing stays on and the outbox keeps the changes.
// Reads the COMBINED connectivity signal (lib/offline-state, card #147):
// browser events + realtime socket state + the on-demand heartbeat. The
// browser's "online" alone lies on captive portals; `degraded` is that
// lie caught — the network is up enough for the OS but not for us.
//
// #146: the banner also says what offline MEANS for the work — the
// queued count from the engine registry (lib/sync, one number across
// every live engine), so "changes will sync" became "3 changes will
// sync". The count, not the verdict, is the user's actual question.
//
// #258: the banner is the offline ENTRY to the queue panel. A queue
// with records makes the chip itself the button that opens it (the
// persisted queue, not the engine count, decides); an empty queue
// keeps the passive chip — nothing to show, nothing to open.
import { Show, createSignal, onSettled } from 'solid-js';

import { connectivity, onConnectivityChange } from '../lib/offline-state';
import { listQueue, subscribeQueue } from '../lib/offline-queue';
import { openQueuePanel } from '../lib/queue-panel';
import { onPendingOpCountChange, pendingOpCount } from '../lib/sync';

/** The chip's state dot: lie-fi breathes, offline is still. */
function BannerDot(props: { degraded: boolean }) {
  return (
    <span class={['h-1.5 w-1.5 rounded-full bg-amber-400', { 'animate-pulse': props.degraded }]} />
  );
}

export function ConnectionBanner() {
  const [status, setStatus] = createSignal(connectivity());
  // An engine that goes away says so from its cleanup.
  const [pending, setPending] = createSignal(pendingOpCount(), { ownedWrite: true });
  // The durable queue (#258): non-empty is what makes the chip an
  // entry — the same list the panel shows, so the two can't disagree.
  const [queue, setQueue] = createSignal(listQueue());

  // The cleanups are RETURNED, not registered with onCleanup — inside
  // onSettled that call is forbidden and would throw mid-settle.
  onSettled(() => {
    const offStatus = onConnectivityChange(() => setStatus(connectivity()));
    const offPending = onPendingOpCountChange(() => setPending(pendingOpCount()));
    const offQueue = subscribeQueue(setQueue);
    return () => {
      offStatus();
      offPending();
      offQueue();
    };
  });

  // Lie-fi is a work-in-progress state, so its dot breathes; offline is
  // settled and still. Same chip otherwise — the message carries the
  // difference, the palette doesn't (ADR-16's rationed semantics).
  const degraded = () => status() === 'degraded';

  // The queued work, in the user's words: "changes" alone when the queue
  // is empty, the count the moment it isn't.
  // Offline is read-only, so the only work waiting is what was already on
  // its way when the connection dropped.
  const message = () => {
    // The durable queue also holds changes from pages that are closed.
    const queued = queue().filter(
      (action) => action.state === 'waiting' || action.state === 'sending',
    );
    const n = Math.max(pending(), queued.length);
    const work = n === 0 ? 'changes' : `${n} ${n === 1 ? 'change' : 'changes'}`;
    if (degraded()) return `Weak connection — ${work} will sync when it improves`;
    return n === 0
      ? 'Offline — read only until you reconnect'
      : `Offline — read only · ${work} will send when you reconnect`;
  };

  return (
    <Show when={status() !== 'online'}>
      <div
        role="status"
        class="orb-conn fixed bottom-4 z-[55] rounded-full bg-neutral-900 text-xs font-medium text-white shadow-lg dark:bg-neutral-100 dark:text-neutral-900"
      >
        <Show
          when={queue().length > 0}
          fallback={
            <span class="flex items-center gap-2 px-3 py-1.5">
              <BannerDot degraded={degraded()} />
              {message()}
            </span>
          }
        >
          <button
            type="button"
            title="Open the queued changes"
            class="flex items-center gap-2 rounded-full px-3 py-1.5 text-inherit hover:bg-white/10 dark:text-inherit dark:hover:bg-black/10"
            onClick={() => openQueuePanel()}
          >
            <BannerDot degraded={degraded()} />
            {message()}
          </button>
        </Show>
      </div>
    </Show>
  );
}
