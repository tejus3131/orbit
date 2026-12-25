// The board header's sync status chip (#146): ONE chip where the old
// Syncing pill, Offline pill and SyncWatermark used to sit — their
// states merged, because two surfaces saying adjacent things was the
// bug. "Synced HH:MM" is the watermark (SyncWatermark's contract,
// folded in here), "Syncing N…" the old pill with the count added,
// "Offline · N pending" what offline means for the work, and "N failed"
// a button that opens the existing failures tray.
//
// Screen readers hear state TRANSITIONS, not counts: the polite live
// region re-announces only when the state's kind changes, so a burst
// of queued edits is one announcement and keystrokes (which never
// enqueue ops) stay silent.
import { Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';

import { connectivity, onConnectivityChange, type Connectivity } from '../lib/offline-state';
import { syncChipState, type SyncChipState } from '../lib/sync-chip';
import { Icon } from './ui/Icon';

function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** What the live region says on entering a state — once per kind change. */
function announceFor(state: SyncChipState): string {
  const changes = (count: number) => `${count} ${count === 1 ? 'change' : 'changes'}`;
  switch (state.kind) {
    case 'failed':
      return `${changes(state.count)} didn't save`;
    case 'syncing':
      return `Syncing ${changes(state.count)}`;
    case 'offline':
      return `Offline — ${changes(state.count)} will sync`;
    case 'synced':
      return 'All changes synced';
  }
}

export function SyncStatusChip(props: {
  /** This surface's local in-flight ops. Parked ops count — pending
   *  must not look synced. */
  pending: () => number;
  /** Unresolved failed writes — the tray's own list, so the chip and
   *  its badge never disagree. */
  failed: () => number;
  /** Opens the failures tray — the failed state is its button. */
  onOpenFailures: () => void;
  /** #149 — this board's last-synced watermark, wired by the surface
   *  that owns the board (the board header, from
   *  lib/board-watermarks). Boardless chips (tags, search) leave it
   *  off — the watermark module then never enters their routes'
   *  initial bundles (see lib/board-watermarks' header note). */
  watermark?: {
    /** The stamp's time — nullish when this board never synced. */
    at: () => number | null | undefined;
    /** Fires when this board's watermark changes. */
    onChange: (listener: () => void) => () => void;
  };
  /** Playground/test seam: override the connectivity verdict. */
  connectivity?: () => Connectivity;
}) {
  const [live, setLive] = createSignal(connectivity());
  // The cleanups are RETURNED, not registered with onCleanup — inside
  // onSettled that call is forbidden and would throw mid-settle.
  onSettled(() => onConnectivityChange(() => setLive(connectivity())));
  const verdict = () => props.connectivity?.() ?? live();

  // SyncWatermark's contract, folded in (#146): the last durable
  // revision's stamp. Read inside the settle callback (a tracked
  // scope), then kept fresh by the listener — the same wiring the old
  // chip carried. The watermark arrives through the seam (#149), so
  // the chip itself stays decoupled from the module that stores it.
  const [syncedAt, setSyncedAt] = createSignal<number | null | undefined>(null);
  onSettled(() => {
    const watermark = props.watermark;
    if (!watermark) return;
    setSyncedAt(watermark.at());
    return watermark.onChange(() => setSyncedAt(watermark.at()));
  });

  const state = createMemo(() =>
    syncChipState({
      failed: props.failed(),
      pending: props.pending(),
      connectivity: verdict(),
    }),
  );

  // The polite announcer dedupes on the state's KIND: counts churn per
  // op, transitions are what a screen reader needs to hear.
  let announced: SyncChipState['kind'] | undefined;
  const [announcement, setAnnouncement] = createSignal('');
  createEffect(
    () => state().kind,
    (kind) => {
      if (announced === kind) return;
      // A board that opens already synced has nothing to announce.
      const opening = announced === undefined;
      announced = kind;
      if (opening && kind === 'synced') return;
      setAnnouncement(announceFor(state()));
    },
  );

  // One memo, narrowed per state — the Show children get the typed
  // branch, not the whole union.
  const branches = createMemo(() => {
    const current = state();
    return {
      failed: current.kind === 'failed' ? current : undefined,
      syncing: current.kind === 'syncing' ? current : undefined,
      offline: current.kind === 'offline' ? current : undefined,
      synced: current.kind === 'synced',
    };
  });

  // The stamp's text — the same getter the compiler would memoize, kept
  // explicit so the read happens once per stamp.
  const stamp = createMemo(() => {
    const at = syncedAt();
    return at ? `${branches().offline ? 'Last synced' : 'Synced'} ${formatTime(at)}` : 'Synced';
  });
  // The stamp shows on the synced face always, and on the offline face
  // only once a stamp exists (how stale the reads are).
  const stampVisible = () => branches().synced || (branches().offline && syncedAt() != null);

  return (
    <>
      <span role="status" aria-live="polite" class="sr-only">
        {announcement()}
      </span>
      <Show when={branches().failed}>
        {(failed) => (
          <button
            type="button"
            title="Open the changes that didn’t save"
            class="flex items-center gap-1.5 rounded-full bg-red-50 px-2 py-0.5 text-red-600 dark:bg-red-950 dark:text-red-400"
            onClick={() => props.onOpenFailures()}
          >
            <Icon name="warning" />
            {failed().count} failed
          </button>
        )}
      </Show>
      <Show when={branches().syncing}>
        {(syncing) => (
          <span class="flex items-center gap-1.5 rounded-full bg-neutral-100 px-2 py-0.5 dark:bg-neutral-800">
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-orb-info" />
            Syncing {syncing().count}…
          </span>
        )}
      </Show>
      <Show when={branches().offline}>
        {(offline) => (
          <span
            title="Your changes are safe — they sync when you reconnect"
            class="flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-amber-600 dark:bg-amber-950 dark:text-amber-400"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-amber-500" />
            Offline · {offline().count} pending
          </span>
        )}
      </Show>
      {/* #149 — the stamp: "Synced HH:MM" normally; beside the offline
          pending count it reads "Last synced" — how stale the reads are.
          ONE span, not one per state: same classes, same title, and the
          stamp-less "Synced" face stays. */}
      <Show when={stampVisible()}>
        <span
          class="text-neutral-400 max-sm:hidden dark:text-neutral-500"
          title={syncedAt() ? 'Last synced with the server' : 'Everything is synced'}
        >
          {stamp()}
        </span>
      </Show>
    </>
  );
}
