// The engine's durable source (#137 split): the replayable generator the
// view merge consumes, the external feed slot (a refresh or a re-merge
// request rides it like a durable landing), the transport-status mapping,
// and the stream's lifetime (#241/#254/#260). Pure move from engine.ts —
// same pull order, same gates, same cleanups.

import { createSignal, onCleanup, untrack, type Accessor } from 'solid-js';
import { isServer } from '@solidjs/web';

import { connectivity, onConnectivityChange } from '../offline-state';
import { isAuthRequired } from '../auth-required';
import { isDocumentRender } from './render-mode';
import type { SyncStatus } from './types';

/** A stream source the engine can close (#241): cache.ts's `cancellable`
 *  and `cachedStream` return this shape. Structural on purpose — a plain
 *  iterable (test doubles, an unwired source) simply has no `cancel` and
 *  keeps its pre-#241 behavior; every production source is cancellable. */
type CloseableSource<S> = AsyncIterable<S> & { cancel?: () => void };

export function createEngineStream<S extends object>(options: {
  streamSource: (key: string) => AsyncIterable<S> | Promise<AsyncIterable<S>>;
  boardId: Accessor<string>;
  /** Fresh-identity copy of a snapshot (replay passes need one). */
  clone: (snapshot: S) => S;
  /** Optional reactive wire state (a liveQuery's `status()`), mapped onto
   *  the engine's status words. Absent → the source's onstatus hook. */
  wireStatus?: () => string;
  /** Best-effort durable re-fetch (see the poll in engine.ts). */
  refresh?: () => Promise<S>;
  /** True once the first durable snapshot has merged — the reconnect
   *  gate's second trigger (#260). Read untracked. */
  resolved: () => boolean;
}): {
  status: () => SyncStatus;
  sessionExpired: () => boolean;
  /** The generator the engine's stream memo pulls. */
  replayable: () => AsyncGenerator<S>;
  /** An externally supplied snapshot, emitted like a durable value. */
  feed: (snapshot: S) => void;
  /** Best-effort durable re-fetch → feed. */
  refreshNow: () => Promise<void>;
} {
  const { streamSource, boardId, clone, wireStatus, refresh, resolved } = options;

  // ── durable source + transport status ─────────────────────────────────
  const [statusSignal, setStatus] = createSignal<SyncStatus>('connecting');
  const status = (): SyncStatus => {
    if (wireStatus) {
      const wire = wireStatus();
      if (wire === 'connected') return 'live';
      if (wire === 'reconnecting') return 'reconnecting';
      if (wire === 'closed') return 'offline';
      return 'connecting';
    }
    return statusSignal();
  };

  // View writes land only inside a durable-emission pass (Solid 2's async
  // write scoping), so the engine wraps the source in a replayable
  // generator: releasing guards (failures, dismissals, sweeps) requests a
  // re-emission of the CURRENT snapshot, and the merge that follows runs
  // in the proven in-flight context.
  let replayQueued = false;
  let replayResolve: (() => void) | undefined;

  /** An externally supplied snapshot, waiting to be emitted like a
   *  durable value (refresh feeds, re-merge requests replay it). */
  let external: S | undefined;
  const feed = (snapshot: S) => {
    external = snapshot;
    replayQueued = true;
    replayResolve?.();
  };

  /** Best-effort durable re-fetch → feed. The ACK path uses this to
   *  retire ops whose echo was lost; the poll keeps remote changes
   *  flowing when realtime dies silently. */
  const refreshNow = async () => {
    if (!refresh) return;
    try {
      const snapshot = await refresh();
      feed(snapshot);
    } catch {
      // Best effort — the live stream (or the next poll) will converge.
    }
  };

  // ── stream lifetime (#241) ──────────────────────────────────────────
  // An abandoned pull loop parks on a quiet channel forever (cache.ts's
  // `cancellable` explains why), so a source only ever closes when its
  // engine tells it to. The engine owns exactly the two abandonment
  // paths: the source displaced by a key recompute (cancelled at the
  // adopt point inside replayable) and the active one at owner disposal
  // — a route leave now releases its live channels' HTTP wires. (The
  // retry-backoff timers' disposal cleanup lives with the pending-count
  // registry in engine.ts — disjoint state, same owner.)
  let activeSource: CloseableSource<S> | null = null;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    activeSource?.cancel?.();
    activeSource = null;
  });

  const [sessionExpired, setSessionExpired] = createSignal(false);

  // A source that failed while the network was down stays failed: the
  // live wire retries a connection it had, not one it never got. When
  // connectivity returns, pull a fresh source (#254). #260 widens the
  // re-pull to a source that never delivered anything (a surface opened
  // offline with nothing saved): its engine is unresolved and just as
  // dead, so reconnect is the moment it finally loads — without it the
  // "needs a connection" state would persist until a manual reload.
  const [generation, setGeneration] = createSignal(0);
  if (!isServer) {
    onCleanup(
      onConnectivityChange(() => {
        if (connectivity() === 'online' && (untrack(status) === 'offline' || !untrack(resolved))) {
          setGeneration((n) => n + 1);
        }
      }),
    );
  }

  async function* replayable(): AsyncGenerator<S> {
    // Tracked: a new generation recomputes the stream memo.
    generation();
    // live() sources arrive through an async wrapper (in-process or over
    // the wire) — the source itself resolves from a promise.
    const source = await streamSource(boardId());
    // #241 — the adopt point. The engine owns this source's lifetime:
    // cancel the one this pull displaced (a key recompute started here
    // while the older loop still held the old channel), and never adopt
    // after disposal (the owner left while the source was resolving —
    // no pull will follow, so close it now).
    const closeable = source as CloseableSource<S>;
    const displaced = activeSource;
    activeSource = closeable;
    if (disposed) {
      closeable.cancel?.();
      activeSource = null;
      return;
    }
    displaced?.cancel?.();
    if (!wireStatus) {
      (source as { onstatus?: (next: string) => void }).onstatus = (next: string) => {
        if (next === 'connected') setStatus('live');
        else if (next === 'reconnecting') setStatus('reconnecting');
        else if (next === 'closed') setStatus('offline');
      };
    }
    const iterator = source[Symbol.asyncIterator]();
    let current: S | undefined;
    let pendingNext: Promise<IteratorResult<S>> | undefined;
    const nextValue = () => (pendingNext ??= iterator.next());
    if (isServer && isDocumentRender()) {
      // The DOCUMENT render only needs the first value: SSR renders it,
      // hydration adopts it, and the client re-connects the channel over
      // its own wire. Pulling further here would hold the response open
      // forever. (Only for document renders — the live-wire producers
      // below also run on the server, and they must keep streaming.)
      const first = await nextValue();
      if (!first.done) yield first.value;
      return;
    }
    while (true) {
      // A fed snapshot (refresh safety net) is emitted exactly like a
      // durable landing — same merge path, same retirement rules.
      if (external !== undefined) {
        const fed = external;
        external = undefined;
        current = fed;
        replayQueued = false;
        yield clone(fed);
        continue;
      }
      const gate = new Promise<void>((resolve) => {
        replayResolve = resolve;
      });
      let winner: { result: IteratorResult<S> } | undefined;
      try {
        winner = await Promise.race([
          nextValue().then((result) => ({ result })),
          gate.then(() => undefined),
        ]);
      } catch (error) {
        if (isAuthRequired(error)) setSessionExpired(true);
        throw error;
      }
      replayResolve = undefined;
      if (winner === undefined) {
        // A feed woke the loop: back to the external check above, which
        // emits it. (The replay branch that used to live here — yielding
        // clone(current) directly — silently failed to commit view writes
        // when the gate resolved from an async continuation, e.g. a
        // failed op's revert; the feed branch commits from every
        // context, proven by the refresh poll.)
        continue;
      }
      pendingNext = undefined;
      if (winner.result.done) return;
      current = winner.result.value;
      yield current;
      if (replayQueued) {
        replayQueued = false;
      }
    }
  }

  return { status, sessionExpired, replayable, feed, refreshNow };
}
