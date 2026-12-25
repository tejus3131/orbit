// The offline queue panel (#258): the list of queued changes and what
// each one can do — cancel, retry, apply anyway, discard. Mounted once
// in App.tsx; it reads ONLY the public queue API (lib/offline-queue),
// never the session memo: the queue is user-scoped inside that module
// (a signed-out device sees an empty queue, so nothing renders), and a
// session read in App's render body rebuilds the whole app tree.
//
// Two entries open the same panel (lib/queue-panel holds the flag):
// the connection banner while offline, and the chip below when the
// app is online with refused work — failed and conflict records never
// send on their own, so they must stay reachable after the offline
// banner is gone. Waiting work gets no online entry: the drainer
// sends it.
import { For, Show, createEffect, createSignal, onSettled } from 'solid-js';

import { connectivity, onConnectivityChange } from '../lib/offline-state';
import {
  cancelQueued,
  dependentsOf,
  listQueue,
  retryQueued,
  subscribeQueue,
  type QueuedAction,
} from '../lib/offline-queue';
import { closeQueuePanel, openQueuePanel, queuePanelOpen } from '../lib/queue-panel';
import { Icon } from './ui/Icon';

/** The state's plain word — the chip's colour never carries it alone. */
function stateLabel(state: QueuedAction['state']): string {
  switch (state) {
    case 'waiting':
      return 'Waiting';
    case 'sending':
      return 'Sending';
    case 'failed':
      return 'Didn’t send';
    case 'conflict':
      return 'Conflict';
  }
}

function stateChipClass(state: QueuedAction['state']): string {
  switch (state) {
    case 'waiting':
      return 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300';
    case 'sending':
      return 'bg-orb-info-tint text-orb-info';
    case 'failed':
      return 'bg-red-50 text-red-600 dark:bg-red-950 dark:text-red-400';
    case 'conflict':
      return 'bg-amber-50 text-amber-600 dark:bg-amber-950 dark:text-amber-400';
  }
}

/** A cancel waiting for its confirmation: the record that asked, and the
 *  other queued changes cancelQueued would remove with it. */
type Confirming = { id: string; count: number; summaries: string[] };

/** One queued change: its sentence, its state, and its actions. */
function QueueRow(props: {
  action: QueuedAction;
  /** The pending cancel confirmation, when this row is the one asking. */
  confirming: Confirming | null;
  onAskCancel: (id: string) => void;
  onConfirmCancel: (id: string) => void;
  onKeep: () => void;
  onRetry: (id: string, applyAnyway: boolean) => void;
}) {
  // Refused work (failed, conflict) carries its reason and a decision;
  // waiting work only cancels.
  const refused = () => props.action.state === 'failed' || props.action.state === 'conflict';
  const confirm = () => (props.confirming?.id === props.action.id ? props.confirming : null);

  return (
    <li class="rounded-xl border border-neutral-200 bg-neutral-50 p-3 dark:border-neutral-700 dark:bg-neutral-800/50">
      <p class="text-sm font-medium text-neutral-900 dark:text-neutral-100">
        {props.action.summary}
      </p>
      <span
        class={[
          'mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium',
          stateChipClass(props.action.state),
        ]}
      >
        <Show when={props.action.state === 'sending'}>
          <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-orb-info" />
        </Show>
        {stateLabel(props.action.state)}
      </span>
      <Show when={refused() && props.action.reason}>
        <p class="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{props.action.reason}</p>
      </Show>
      <Show
        when={confirm()}
        fallback={
          <div class="mt-2 flex flex-wrap items-center gap-2">
            <Show
              when={refused()}
              fallback={
                // A change on the wire can no longer be taken back.
                <button
                  hidden={props.action.state === 'sending'}
                  type="button"
                  class="rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950"
                  onClick={() => props.onAskCancel(props.action.id)}
                >
                  Cancel
                </button>
              }
            >
              <button
                type="button"
                class="rounded-md bg-orb-accent px-2 py-1 text-xs font-semibold text-orb-on-accent hover:bg-orb-accent-hover"
                onClick={() => props.onRetry(props.action.id, props.action.state === 'conflict')}
              >
                {props.action.state === 'conflict' ? 'Apply anyway' : 'Try again'}
              </button>
              <button
                type="button"
                class="rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950"
                onClick={() => props.onAskCancel(props.action.id)}
              >
                Discard
              </button>
            </Show>
          </div>
        }
      >
        {(asking) => (
          <div class="mt-2 rounded-lg bg-red-50 p-2 dark:bg-red-950/40">
            <p class="text-xs text-neutral-600 dark:text-neutral-300">
              This takes {asking().count} other queued {asking().count === 1 ? 'change' : 'changes'}{' '}
              with it. Cancel them all?
            </p>
            <ul class="mt-1 list-disc pl-4 text-xs text-neutral-600 dark:text-neutral-300">
              <For each={asking().summaries}>{(summary) => <li>{summary}</li>}</For>
            </ul>
            <div class="mt-1.5 flex items-center gap-2">
              <button
                type="button"
                class="rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-500"
                onClick={() => props.onConfirmCancel(props.action.id)}
              >
                Cancel all
              </button>
              <button
                type="button"
                class="rounded-md px-2 py-1 text-xs font-medium text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200"
                onClick={() => props.onKeep()}
              >
                Keep
              </button>
            </div>
          </div>
        )}
      </Show>
    </li>
  );
}

export function QueuePanel() {
  // Seeded from the cached snapshot, kept fresh by the queue's own
  // change notifications — the same source listQueue serves, so the
  // panel reads what the store persisted (a reopened app repopulates
  // it from IndexedDB without any extra wiring here).
  const [queue, setQueue] = createSignal(listQueue());
  // The combined verdict: while offline the banner is the entry, and
  // this chip would sit under it.
  const [status, setStatus] = createSignal(connectivity());
  const [confirming, setConfirming] = createSignal<Confirming | null>(null);

  const attention = () =>
    queue().filter((action) => action.state === 'failed' || action.state === 'conflict');

  let panelEl: HTMLDivElement | undefined;
  let entryEl: HTMLButtonElement | undefined;

  // Closing returns focus that was inside the panel to the online chip
  // when it's still on screen (the banner that opened the panel may be
  // gone after a reconnect); otherwise the browser parks it on <body>
  // as the panel unmounts.
  const close = () => {
    const fromPanel = panelEl?.contains(document.activeElement) === true;
    closeQueuePanel();
    if (fromPanel && entryEl?.isConnected) entryEl.focus();
  };

  // Cancel routes through dependentsOf: a record other queued records
  // depend on (a create whose followers are still queued) takes them
  // with it, so the user confirms the group, not just the one row.
  const askCancel = (id: string) => {
    const dependents = dependentsOf(id);
    if (dependents.length === 0) {
      void cancelQueued(id);
      return;
    }
    const summaries = queue()
      .filter((action) => dependents.includes(action.id))
      .map((action) => action.summary);
    setConfirming({ id, count: dependents.length, summaries });
  };
  const confirmCancel = (id: string) => {
    setConfirming(null);
    void cancelQueued(id);
  };
  // Conflict clears the refusal AND the captured expected state; a
  // plain failure only clears the refusal.
  const retry = (id: string, applyAnyway: boolean) => {
    void (applyAnyway ? retryQueued(id, { applyAnyway: true }) : retryQueued(id));
  };

  // An emptied queue closes the panel: everything sent (or was
  // cancelled), and a later queued change must not pop it open
  // uninvited. The apply half is the write-allowed side.
  createEffect(
    () => (queuePanelOpen() ? queue().length : 1),
    (count) => {
      if (count === 0) closeQueuePanel();
    },
  );

  // Keyboard users land inside the panel when it opens, not under it;
  // queue churn while it stays open never steals focus back.
  let wasOpen = false;
  createEffect(
    () => queuePanelOpen(),
    (isOpen) => {
      if (isOpen && !wasOpen) panelEl?.focus();
      wasOpen = isOpen;
    },
  );

  // The chip's appearance is announced — the banner carries
  // role="status" for the offline half; this is the online half.
  let announced = -1;
  const [announcement, setAnnouncement] = createSignal('');
  createEffect(
    () => (status() === 'online' ? attention().length : 0),
    (count) => {
      if (count === announced) return;
      announced = count;
      if (count > 0) setAnnouncement(`${count} ${count === 1 ? 'change' : 'changes'} didn’t send`);
    },
  );

  // The cleanups are RETURNED, not registered with onCleanup — inside
  // onSettled that call is forbidden and would throw mid-settle.
  onSettled(() => {
    const offQueue = subscribeQueue(setQueue);
    const offStatus = onConnectivityChange(() => setStatus(connectivity()));
    const onKey = (event: KeyboardEvent) => {
      if (queuePanelOpen() && event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      offQueue();
      offStatus();
      window.removeEventListener('keydown', onKey);
    };
  });

  return (
    <>
      <span role="status" aria-live="polite" class="sr-only">
        {announcement()}
      </span>
      {/* The online entry: refused work stays reachable when the
          offline banner is gone. The count is the user's question
          ("how much is stuck?"); the title says what clicking does. */}
      <Show when={status() === 'online' && attention().length > 0}>
        <button
          ref={entryEl}
          type="button"
          title="Open the queued changes"
          class="fixed bottom-4 left-4 z-[55] flex items-center gap-2 rounded-full bg-red-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg hover:bg-red-500"
          onClick={() => openQueuePanel()}
        >
          <Icon name="warning" />
          {attention().length} {attention().length === 1 ? 'change' : 'changes'} didn’t send
        </button>
      </Show>
      {/* The panel — a non-modal dialog: the page behind stays usable,
          Escape and the × close it, and it closes itself when the
          queue empties (sent or cancelled). */}
      <Show when={queuePanelOpen() && queue().length > 0}>
        <div
          ref={panelEl}
          role="dialog"
          aria-modal="false"
          aria-labelledby="queue-panel-heading"
          tabindex="-1"
          class="fixed bottom-3 left-3 z-[56] max-h-[70vh] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-3 shadow-2xl dark:border-neutral-700 dark:bg-neutral-900"
        >
          <div class="flex items-center justify-between px-1 pb-1 pt-0.5">
            <h2
              id="queue-panel-heading"
              class="text-sm font-semibold text-neutral-900 dark:text-neutral-100"
            >
              Queued changes
            </h2>
            <button
              type="button"
              aria-label="Close"
              class="rounded-md px-1.5 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
              onClick={() => close()}
            >
              ×
            </button>
          </div>
          <ul class="flex flex-col gap-2">
            <For each={queue()} keyed={(action) => action.id}>
              {(action) => (
                <QueueRow
                  action={action()}
                  confirming={confirming()}
                  onAskCancel={askCancel}
                  onConfirmCancel={confirmCancel}
                  onKeep={() => setConfirming(null)}
                  onRetry={retry}
                />
              )}
            </For>
          </ul>
        </div>
      </Show>
    </>
  );
}
