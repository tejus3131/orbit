// The Orbit sync engine — the outbox pattern the realtime-collaboration
// products use (Figma's local-first write path; the classic pending-queue
// reconciliation lifecycle), adapted to Solid 2's live sources.
//
// Rules of the engine:
//   1. A user action applies to the local view IMMEDIATELY. Nothing — not
//      the server, not a pending echo, not another action — blocks it.
//   2. Every applied op guards the entities it touched: while an op is in
//      flight, incoming server snapshots do not overwrite those entities
//      (local-wins-until-echo), so echoes that lag a commit never flash.
//   3. The server call's resolution is the ACK. On ACK the guard holds
//      until the live stream ECHOES the change (the echo retires it,
//      swapping temp entities for real ids). On failure — or timeout — the
//      op is marked failed and the view is re-merged without its guard,
//      which restores the durable state; a retryable error is surfaced.
//   4. Ops are independent: different entities mutate concurrently; the
//      same entity is last-write-wins locally, server-wins on echo.
//
// Solid 2 discipline this file follows (learned the hard way):
//   * Reads lag writes — the engine never reads a store right after
//     writing it; retirement decisions are made from data read BEFORE any
//     write, and re-merges use explicit guard-release sets.
//   * The view store is written ONLY from reactive effect contexts (the
//     merge paths below); async continuations (server ACK/NACK) touch the
//     ops store and signals, then request a merge through a signal.
//   * Store setters take draft functions (no path setters).
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  onCleanup,
  onSettled,
  type Accessor,
  untrack,
} from 'solid-js';
import { getRequestEvent, isServer } from '@solidjs/web';

import type { BoardSnapshot } from './boards';
import { errorMessage } from './error-message';
import { connectivity, onConnectivityChange } from './offline-state';
import { errorCodeOf, type ErrorCode } from './errors/catalogue';
import { isAuthRequired } from './auth-required';
import { backoffDelayMs, classifyFailure } from './retry-policy';
import { swOutboxChanged } from './sw-update';
import { captureMutationEcho, captureOpFailed } from './telemetry';

export type SyncStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

/** A stream source the engine can close (#241): cache.ts's `cancellable`
 *  and `cachedStream` return this shape. Structural on purpose — a plain
 *  iterable (test doubles, an unwired source) simply has no `cancel` and
 *  keeps its pre-#241 behavior; every production source is cancellable. */
type CloseableSource<S> = AsyncIterable<S> & { cancel?: () => void };

export interface PendingOp {
  id: string;
  kind: string;
  /** Entities this op guards: snapshots won't overwrite them while in flight. */
  guards: string[];
  /** Entities created locally, replaced by real ids when the echo lands. */
  tempIds: string[];
  status: 'inFlight' | 'failed';
  error?: string;
  /** The failure's catalogue code (docs/standards/errors.md), when the
   *  server raised one — drives the toast's per-code hint and whether
   *  retry can help (#120). Cleared on retry with `error`. */
  code?: ErrorCode;
  /** The op's human summary, captured at ENQUEUE time (#121): what the
   *  op was trying to do, in the user's words ("rename card #12 “Fix
   *  login” → “Fix sign-in”"). Absent for ops enqueued without a
   *  `describe` (tests, chat engines) — the toast falls back to generic
   *  copy. */
  summary?: string;
  at: number;
  /**
   * A PROVISIONAL op relayed from another viewer (never sent by this
   * client): its write lives on the author's machine. Guards and echo
   * retirement run identically to local ops; there is no ACK path, no
   * retry, and no failure toast — a dropped provisional silently reverts
   * to the durable state (TTL sweep, or the author's fail relay).
   */
  remote?: boolean;
}

export interface OpSpec<S = unknown> {
  kind: string;
  guards?: string[];
  tempIds?: string[];
  /** Temp ids this op's write DEPENDS on: it is a follow-up (an edit or
   *  delete) on an entity a pending create is still minting. The engine
   *  orders it behind that create — its send fires only once the
   *  create's echo resolved the durable id, and it fails with the
   *  create if the create fails — so a provisional id is never sent
   *  (#230). */
  awaits?: string[];
  /** Apply the op to the local view draft. Runs synchronously on mutate. */
  apply: (draft: S) => void;
  /** The server call — its resolution is the ACK. Absent for a
   *  provisional (relayed) op: the write lives on the author's machine.
   *  Receives the durable ids of the awaited temp ids, keyed by those
   *  temp ids (empty when the op awaits nothing). */
  send?: (resolved: Record<string, string>) => Promise<unknown>;
  /** The op's human summary, evaluated ONCE at enqueue (#121) — before
   *  the local apply, while the view still holds the old values. The
   *  registries build it (`describeBoardOp` / `describeWorkspaceOp`). */
  describe?: () => string;
  /** True when the durable snapshot contains this op's change. */
  echo: (durable: S) => boolean;
  /** A create op's id resolution (#230): given the durable snapshot
   *  whose echo retired it, the durable ids it minted, keyed by its
   *  temp ids. Follow-ups parked on those temp ids send these. */
  resolveIds?: (durable: S) => Record<string, string>;
  /** The same resolution off the ACK's VALUE instead of the echo —
   *  a create's server call returns the minted row, so follow-ups
   *  parked behind it send as soon as the write is durable, not a
   *  round-trip later when the echo lands (#230). */
  resolveAck?: (ack: unknown) => Record<string, string>;
  /** Behavior telemetry (the taxonomy's stable core): fires ONCE when
   *  this AUTHOR op's echo retires — the write is durable, which is the
   *  moment the action actually happened. Provisional (relayed) ops never
   *  fire it: the author's own client counts the action once. */
  telemetry?: () => void;
  /** #144 — transport-park: when true for a send failure, the op is
   *  HELD (it stays in flight — local apply kept, guard held, no
   *  failure toast, no revert) instead of failing, and the outbox drain
   *  re-dispatches it via `resume` when connectivity returns. Absent →
   *  every failure fails the op (the pre-#144 semantics). The closure
   *  decides what counts as transport: typically "no catalogue code AND
   *  the connectivity verdict is not online". */
  parkOnTransport?: (error: unknown) => boolean;
  /** #144 — what a durably queued op writes. Superseding such an op
   *  drops its record, so only a newer LOCAL op that writes all of these
   *  may do it; a held one also survives a relayed op. Absent → the op is
   *  superseded by any op sharing its guards, as before. */
  writes?: string[];
  /** #145 — safe to repeat after an AMBIGUOUS failure (the request may
   *  have landed; only the answer was lost). True only for writes a
   *  replay can never duplicate: the registries set it from the
   *  idempotency of the op kind (a card create dedupes through its
   *  client_op server-side; pure sets are naturally safe). Absent/false
   *  → a retryable failure fails the op exactly as before, never
   *  auto-retries. */
  idempotent?: boolean;
}

/** Guard id for the board's own row (name etc.). */
export const BOARD_ENTITY = 'board';
/** Guard id for this viewer's effective access on the open board — an
 *  access-change op holds it provisionally until the durable echo flips
 *  the snapshot's value (the viewer↔editor switch). */
export const ACCESS_ENTITY = 'my-access';

/**
 * True during a DOCUMENT render on the server (SSR). The live-wire
 * producers also run server-side — for them this is false, so they keep
 * streaming; only the document render needs "first value, then finish".
 */
export function isDocumentRender(): boolean {
  if (!isServer) return false;
  const url = getRequestEvent()?.request.url ?? '';
  return !url.includes('/_server/');
}

const ACK_TIMEOUT_MS = 10_000;
/** After a RETRY's send resolves, check for a lost echo this fast: the
 *  first attempt's failure was likely transport-level (the write may
 *  already be durable, the response lost), so the echo is expected
 *  imminently — don't hold the guard for a full ACK window (#230's
 *  dispatchOp refactor had silently widened this to ACK_TIMEOUT_MS). */
const RETRY_SWEEP_MS = 200;

// ── the global outbox registry (the SW update flow's counter) ─────────────
// Each engine reports its own in-flight count; the update decision reads
// the SUM. Module-level: engines are created per page/surface, and the
// "safe to update" moment is when NO engine holds edits.
let engineSeq = 0;
const enginePending = new Map<number, number>();

// ── the app-wide pending count (the offline banner + unload guard, #146) ──
// The same registry, read as one number: a parked card op and an
// in-flight chat message are both the user's unsaved work, and the
// banner's "N changes will sync" counts both.
let pendingTotal = 0;
const pendingListeners = new Set<() => void>();

function setPendingTotal(total: number): void {
  if (total === pendingTotal) return;
  pendingTotal = total;
  for (const listener of pendingListeners) listener();
}

/** Local in-flight ops across every live engine. Remote provisionals
 * don't count — they are another viewer's work, not this device's. */
export function pendingOpCount(): number {
  return pendingTotal;
}

/** Subscribe to pending-count changes (a Solid signal wraps this in the UI). */
export function onPendingOpCountChange(listener: () => void): () => void {
  pendingListeners.add(listener);
  return () => pendingListeners.delete(listener);
}

/** How long after an ACK to wait for the live echo before refreshing. */
const ECHO_GRACE_MS = 2_500;
/** Client-side durable poll interval — realtime's silent-death fallback. */
const POLL_MS = 20_000;
/** Sweep cadence — retire missed echoes, expire provisional TTLs. */
const SWEEP_MS = 5_000; /**
 * A provisional (relayed) op whose echo never lands — the author's write
 * failed silently or their client vanished. The prediction reverts to the
 * durable state after this long; the author's own outbox surfaces the
 * failure to THEM immediately.
 */
const REMOTE_TTL_MS = 15_000;

export type Engine<S> = {
  view: () => S;
  status: () => SyncStatus;
  /** The live source ended because the server refused the session (#251):
   *  the owning route sends the visitor to sign-in. A source error stops
   *  inside the engine, so no error boundary would ever see this one. */
  sessionExpired: () => boolean;
  ops: () => PendingOp[];
  /** LOCAL failures only — remote provisionals never surface. */
  failed: () => PendingOp[];
  /** Local in-flight ops only (the "Syncing" pill ignores provisionals). */
  saving: () => boolean;
  mutate: (spec: OpSpec<S>, id?: string) => string;
  /** #144 — rehydrate a PERSISTED op under its stored id: the instant
   *  local apply and guards of mutate, but NO dispatch (the outbox
   *  drain owns when a held op sends — one drainer per browser, in
   *  queue order). The op lands in the held set; `resume` dispatches
   *  it. Idempotent per engine instance: the controller only replays
   *  records whose id is not already in the ops list. */
  replay: (spec: OpSpec<S>, id: string) => void;
  /** #144 — dispatch a held (parked or replayed) op: false when there
   *  was nothing held to dispatch (already sending, failed, absent),
   *  so a drainer never awaits a settle that cannot come. */
  resume: (opId: string) => boolean;
  /** #256 — fail a HELD op from the outside: its durable record was
   *  refused by the server while its authoring surface had it parked
   *  (another tab's drain took the send over and got the answer). The
   *  op was never dispatched here, so no failure callback of its own
   *  will ever run — without this it would sit held forever, pending
   *  and quiet. Same tail as a send failure: marked failed with the
   *  plain reason, reverted, surfaced in the failures tray. */
  failHeld: (opId: string, message: string) => void;
  /**
   * Apply another viewer's op as a PROVISIONAL prediction: same instant
   * apply and guards as a local op, retirement when the durable echo
   * contains its effect, silent revert when the author reports failure
   * (failRemote) or the prediction goes stale (no write ever lands).
   * Returns the op id, or null when an op id is already applied.
   */
  applyRemote: (spec: OpSpec<S>, opId: string) => string | null;
  /** The author's write failed: drop that provisional and revert. */
  failRemote: (opId: string) => void;
  retry: (opId: string) => void;
  dismiss: (opId: string) => void;
  isSaving: (entityId: string) => boolean;
  /** A locally created entity whose real id hasn't been echoed yet. */
  isTemp: (entityId: string) => boolean;
  /** An entity whose op just failed and reverted (#121) — true for a
   *  short flash window after the revert, so the surface can highlight
   *  it where it reappeared. Guards and temp ids both count. */
  reverted: (entityId: string) => boolean;
  /** True once the first durable snapshot (live or cache-seeded) has
   *  merged — the difference between "still resolving" and "genuinely
   *  empty". SSR renders unresolved; surfaces gate their empty states
   *  on it (#234: a skeleton owns the unresolved window). */
  resolved: () => boolean;
  /** Best-effort durable re-fetch, fed through the same merge path as
   *  the live stream — a no-op when the engine has no refresh source.
   *  Lets a page heal a stale cached snapshot on demand instead of
   *  waiting for the poll (or the next realtime emission). */
  refresh: () => Promise<void>;
};

/**
 * The generic outbox engine over any snapshot shape: instant local apply,
 * guard-based local-wins-until-echo, replay-based guard release. The board
 * page and the dashboard's board list run this same machinery.
 */
export function createEngine<S extends object>(options: {
  streamSource: (key: string) => AsyncIterable<S>;
  key: Accessor<string>;
  empty: S;
  /** Fold the durable snapshot into the view. `keep` = entities to protect. */
  merge: (draft: S, snapshot: S, keep: ReadonlySet<string>) => void;
  /** Fresh-identity copy of a snapshot (replay passes need one). */
  clone: (snapshot: S) => S;
  /** Normalize a durable snapshot into the L2 entity store (ADR-1). Runs
   *  inside the merge pass on EVERY durable emission — live values and
   *  refresh feeds alike; local op applies never trigger it. Absent when
   *  the engine's shape has no entity projection yet. */
  ingest?: (snapshot: S) => void;
  /** Optional reactive wire state (a liveQuery's `status()`), mapped onto
   *  the engine's status words. Absent → the source's onstatus hook. */
  status?: () => string;
  /**
   * Best-effort durable re-fetch. Feeds a fresh snapshot through the same
   * merge path as the live stream: retires ACK'd ops whose echo was lost,
   * and keeps the view converging even when realtime is silently dead
   * (the poll below) — realtime outages degrade to polling, never to
   * "stuck on Syncing".
   */
  refresh?: () => Promise<S>;
}): Engine<S> {
  return createEngineBody(
    options.streamSource,
    options.key,
    options.empty,
    options.merge,
    options.clone,
    options.status,
    options.refresh,
    options.ingest,
  );
}

/** True when both arrays hold the same item identities, same order. */
function sameItems<T>(a: T[], b: T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** Merge two keyed row lists: server rows first, guarded locals appended.
 * Identity-stable: a server row whose content matches the row already in
 * the view keeps the EXISTING object, so `<For>` (keyed by reference)
 * reuses its DOM instead of recreating every row on each emission — the
 * wire delivers fresh objects for unchanged rows too.
 *
 * Snapshot-isolated: a row ENTERING the view is a shallow copy, never the
 * wire's own object. The store would otherwise share row references with
 * the wire snapshot, and an in-place local edit (a card move during its
 * op's flight) would mutate the durable snapshot itself — poisoning every
 * later re-merge into "confirming" the local edit instead of reverting
 * it. Rows are flat DB rows; a spread copies them whole.
 */
function mergeRows<T extends { id: string }>(
  local: T[],
  server: T[],
  keep: ReadonlySet<string>,
): T[] {
  // A guarded provisional row whose create has landed is the same row
  // under its durable id (matched by the create's stamp): keeping it and
  // adding the server's copy showed one card twice for as long as
  // anything queued behind the create held its temp id.
  const stampOf = (row: T) => (row as { client_op?: string | null }).client_op;
  const landed = new Map(server.filter((row) => stampOf(row)).map((row) => [stampOf(row), row]));
  const kept = local
    .filter((row) => keep.has(row.id))
    .map((row) => {
      const durable = stampOf(row) ? landed.get(stampOf(row)) : undefined;
      if (!durable || durable.id === row.id) return row;
      // The local values stay (an edit may still be queued); the server
      // supplies the identity and the number the temp row never had.
      const { number } = durable as { number?: number | null };
      return { ...row, id: durable.id, ...(number != null ? { number } : {}) };
    });
  const keptIds = new Set(kept.map((row) => row.id));
  const prev = new Map(local.map((row) => [row.id, row]));
  return [
    ...server
      .filter((row) => !keptIds.has(row.id))
      .map((row) => {
        const old = prev.get(row.id);
        return old && JSON.stringify(old) === JSON.stringify(row) ? old : { ...row };
      }),
    ...kept,
  ];
}

/** The board engine: the original snapshot shape + its merge. */
export function createBoardEngine(
  streamSource: (boardId: string) => AsyncIterable<BoardSnapshot>,
  boardId: Accessor<string>,
  empty: BoardSnapshot,
  status?: () => string,
  refresh?: () => Promise<BoardSnapshot>,
  /** Normalize each durable snapshot into the L2 entity store. */
  ingest?: (snapshot: BoardSnapshot) => void,
): Engine<BoardSnapshot> {
  return createEngine<BoardSnapshot>({
    streamSource,
    key: boardId,
    empty,
    clone: (snapshot) => ({
      ...snapshot,
      lists: snapshot.lists.slice(),
      cards: snapshot.cards.slice(),
    }),
    merge: mergeBoardSnapshot,
    ...(status ? { status } : {}),
    ...(refresh ? { refresh } : {}),
    ...(ingest ? { ingest } : {}),
  });
}

/** Fold a durable board snapshot into the view (server state minus guards). */
function mergeBoardSnapshot(
  draft: BoardSnapshot,
  snapshot: BoardSnapshot,
  keep: ReadonlySet<string>,
) {
  const lists = mergeRows(draft.lists, snapshot.lists, keep).sort(
    (a, b) => a.position - b.position,
  );
  const listIndex = new Map(lists.map((list, index) => [list.id, index]));
  const cards = mergeRows(draft.cards, snapshot.cards, keep).sort(
    (a, b) =>
      (listIndex.get(a.list_id) ?? 0) - (listIndex.get(b.list_id) ?? 0) || a.position - b.position,
  );
  draft.board = keep.has(BOARD_ENTITY)
    ? draft.board
    : // Snapshot-isolated AND identity-stable: swap the board row only
      // when its content changed, and always as a copy — an in-place
      // rename during an op's flight must not poison the wire snapshot.
      JSON.stringify(draft.board) === JSON.stringify(snapshot.board)
      ? draft.board
      : { ...snapshot.board };
  if (!sameItems(draft.lists, lists)) draft.lists = lists;
  if (!sameItems(draft.cards, cards)) draft.cards = cards;
  draft.revision = snapshot.revision;
  draft.myAccess = keep.has(ACCESS_ENTITY) ? draft.myAccess : snapshot.myAccess;
  // "No access" is durable truth (RLS hides the row) — but hold it while a
  // provisional access change is pending, exactly like myAccess, so a
  // stale pre-grant snapshot can't bounce a just-granted viewer back.
  draft.denied = keep.has(ACCESS_ENTITY) ? draft.denied : snapshot.denied;
}

function createEngineBody<S extends object>(
  streamSource: (key: string) => AsyncIterable<S>,
  boardId: Accessor<string>,
  empty: S,
  merge: (draft: S, snapshot: S, keep: ReadonlySet<string>) => void,
  clone: (snapshot: S) => S,
  wireStatus?: () => string,
  refresh?: () => Promise<S>,
  ingest?: (snapshot: S) => void,
): Engine<S> {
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
  // — a route leave now releases its live channels' HTTP wires.
  let activeSource: CloseableSource<S> | null = null;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    activeSource?.cancel?.();
    activeSource = null;
    // #145 — a pending backoff timer must never re-dispatch into a
    // dead engine (its send would fire a network call after the
    // route left).
    for (const entry of retrying.values()) clearTimeout(entry.timer);
    retrying.clear();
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

  // Lazy: the source's pull starts on the first read — and that first read
  // is deferred to the settle below. An eager pull races the hydration
  // adoption: the $R write lands while the generator's first value is in
  // flight, the dirty-skip drops that landing (and with it the callback
  // that continues the pull), and the stream silently stops. Starting
  // post-settle means landings hit a clean node — deterministic.
  const stream = createMemo(() => replayable(), { loadingValue: empty, lazy: true });
  const durable = createMemo<S>(() => stream(), { lazy: true });

  // ── state ────────────────────────────────────────────────────────────
  // Resolved flips on the first real emission (live or cache-seeded) —
  // never on the source's LOADING seed, which is the same `empty`
  // reference the engine was seeded with. It is what separates "still
  // resolving" from "genuinely empty": the dashboard's empty state
  // waits for it (#234).
  const [resolved, setResolved] = createSignal(false);
  // `as never` — Solid's overload excludes function values (NoFn<T>), and TS
  // can't prove a naked generic `S extends object` is never callable. The
  // public createEngine boundary already constrains S to object. The
  // initial state is cloned: the store shares (and mutates) the object it
  // wraps, so a shared module-level `empty` would leak one engine's rows
  // into the next (stale board flash before the first merge).
  const [view, setView] = createStore<S>(clone(empty) as never);
  const [ops, setOps] = createStore<{ list: PendingOp[] }>({ list: [] });
  // Entities whose op just failed and reverted — the flash window the
  // board surface highlights (#121). Written from the same async
  // continuations that mark ops failed; cleared by a timer so the CSS
  // animation plays exactly once per revert.
  const [reverted, setReverted] = createStore<{ ids: Record<string, true> }>({ ids: {} });
  const REVERT_FLASH_MS = 2_500;
  const markReverted = (ids: string[]) => {
    const fresh = ids.filter((id) => id !== '' && !reverted.ids[id]);
    if (fresh.length === 0) return;
    setReverted((draft) => {
      for (const id of fresh) draft.ids[id] = true;
    });
    setTimeout(() => {
      setReverted((draft) => {
        for (const id of fresh) delete draft.ids[id];
      });
    }, REVERT_FLASH_MS);
  };
  // The SW update flow watches the outbox: while an update waits, the
  // moment this count hits 0 (every queued edit acked) is the safe moment
  // to apply it. The count is GLOBAL (a module-level registry across engines):
  // a second engine's creation would otherwise report 0 while board A
  // still holds in-flight ops, and the update would apply mid-edit.
  //
  // NOT gated by isServer, and that is load-bearing: createEffect consumes
  // a hydration child id on the client, and a client-only effect leaves
  // that slot unreserved on the server — every hydration key after this
  // point shifts by one, the whole owning component hydrates detached
  // (the SSR DOM stays frozen while the live client tree never reaches
  // the document: the dashboard's dead board list, #234, and the board
  // route's duplicate <main>, #229). The server's createEffect mirrors
  // the id and discards the apply, so the registry work below stays
  // client-only in practice.
  const engineId = ++engineSeq;
  createEffect(
    () => ops.list.filter((op) => op.status === 'inFlight' && !op.remote).length,
    (count) => {
      enginePending.set(engineId, count);
      const total = [...enginePending.values()].reduce((sum, n) => sum + n, 0);
      swOutboxChanged(total);
      setPendingTotal(total);
    },
  );
  onCleanup(() => {
    enginePending.delete(engineId);
    // The banner's count must not outlive this engine: in-memory ops
    // die with their route (the durable outbox replays card ops; the
    // rest is the known ADR-0023 gap).
    setPendingTotal([...enginePending.values()].reduce((sum, n) => sum + n, 0));
  });
  // Async continuations request a re-merge through this signal, carrying
  // the guard set to release (reads lag writes, so a re-merge can never
  // re-read the ops store to learn which guards just dropped); the merge
  // itself always runs in the effect below — the context where view writes
  // reliably land.

  let lastDurable: S = empty;
  const specs = new Map<string, OpSpec<S>>();
  // #230 — follow-ups behind pending creates. A create's echo resolves
  // the durable ids its temp ids minted (its resolveIds, read off the
  // retiring snapshot); a follow-up on the provisional row (an edit or
  // delete) parks until then and sends the resolved id, never the
  // provisional one. Capped, mirroring the seenRemote registry above:
  // entries outlive their consumers (a stale editor opened before the
  // swap still resolves through the engine), so eviction is by age,
  // never by "nobody awaits it right now".
  const RESOLVED_IDS_MAX = 512;
  const resolvedIds = new Map<string, string>();
  const rememberResolved = (tempId: string, durableId: string) => {
    resolvedIds.set(tempId, durableId);
    if (resolvedIds.size > RESOLVED_IDS_MAX) {
      const oldest = resolvedIds.keys().next().value;
      if (oldest !== undefined) resolvedIds.delete(oldest);
    }
  };
  const parked = new Map<string, OpSpec<S>>();
  // #144 — held ops: in-flight but with NO server call running. Two
  // kinds live here: a replayed persisted op (entered by the outbox
  // rehydrate, waiting for the drain) and a transport-parked op (its
  // send failed at the transport level while its record is durable —
  // parkOnTransport said hold it). Held ops are exempt from the stale
  // sweep (nothing of their own can time out: they never sent) and from
  // resume (only the drain dispatches them, in queue order).
  const held = new Set<string>();
  // #257 — held ops sent again (the drain, or a manual retry). Their
  // answer is the user's to see — a teammate's relayed op arriving
  // while it is on the wire must not drop them, or a refusal ("someone
  // else changed this") has nobody left to ask.
  const resumed = new Set<string>();
  // #145 — ops waiting out a retry backoff (or a RATE_LIMITED window):
  // the send failed RETRYABLY and the write is idempotent, so instead
  // of failing (revert + failures tray) the engine re-sends on the
  // backoff schedule. The op stays in flight the whole time — visibly
  // pending, never failed. The sweep must not stale a scheduled op (it
  // is waiting, not wedged), and the timer dies when the op leaves the
  // list (retired, dismissed, superseded) or the owner disposes.
  const retrying = new Map<string, { attempts: number; timer: ReturnType<typeof setTimeout> }>();
  const cancelRetry = (id: string) => {
    const entry = retrying.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      retrying.delete(id);
    }
  };

  /**
   * Re-merge the last durable snapshot under the CURRENT guard set —
   * what failures (revert), dismissals and sweeps need. It feeds the
   * snapshot through the external slot rather than replaying it inline:
   * merges delivered by the feed branch commit from every resumption
   * context (the inline replay branch did not).
   */
  const requestReplay = () => {
    feed(lastDurable);
  };

  /** Entities protected right now (read before any write in the same pass). */
  const keepSet = () => {
    const keep = new Set<string>();
    for (const op of ops.list) {
      if (op.status !== 'inFlight') continue;
      for (const id of op.guards) keep.add(id);
      for (const id of op.tempIds) keep.add(id);
    }
    return keep;
  };

  // THE merge driver: every view write happens here, inside a durable
  // emission pass. Retirements are decided from data read BEFORE any
  // write (reads lag writes), then applied with the merge in one pass.
  //
  // The first pull is gated until the initial settle: an eager pull races
  // the hydration adoption ($R's write lands while the generator's first
  // value is in flight, the dirty-skip drops the landing along with the
  // callback that continues the pull, and the stream silently stops).
  // Reading `durable()` for the first time AFTER the settle means the
  // landings hit a clean node — deterministic on reload and first load.
  const [started, setStarted] = createSignal(false);
  onSettled(() => {
    setStarted(true);
    // Client-only refresh poll: realtime can die silently (a rejected
    // binding, a dropped socket that still reports live) — a slow durable
    // re-fetch keeps remote changes and echo retirements flowing anyway,
    // so the worst case degrades to polling, never to a stuck view.
    if (isServer) return;
    const timers: ReturnType<typeof setInterval>[] = [];
    if (refresh) timers.push(setInterval(() => void refreshNow(), POLL_MS));
    // The sweep also retires/stales ops whose echoes missed the stream —
    // provisional TTLs and stuck local guards need it to ever fire.
    timers.push(setInterval(() => sweep(), SWEEP_MS));
    return () => {
      for (const timer of timers) clearInterval(timer);
    };
  });
  createEffect(
    () => (started() ? durable() : undefined),
    (snapshot) => {
      if (snapshot === undefined) return; // pre-settle: nothing to merge yet
      // The LOADING seed is not a durable answer (the same reference as
      // `empty`); only real emissions — cached or live — resolve the view.
      if (snapshot !== empty) setResolved(true);
      lastDurable = snapshot; // the sweep retires against the freshest state
      const retiring = new Set<string>();
      for (const op of [...ops.list]) {
        const spec = specs.get(op.id);
        if (op.status === 'inFlight' && spec?.echo(snapshot)) {
          for (const id of [...op.guards, ...op.tempIds]) retiring.add(id);
        }
      }
      applyWithRetire(snapshot, retiring);
    },
  );

  /** Shared retire + merge pass (writes ops first, then merges once). */
  function applyWithRetire(snapshot: S, retiring: ReadonlySet<string>) {
    const retired: PendingOp[] = [];
    if (retiring.size > 0) {
      // Retirements are collected (a store write runs its draft once) and
      // their telemetry emitted after the write — the echo landed, which
      // is the outbox budget's mutation_echo sample and the moment a
      // behavior event becomes true.
      setOps((draft) => {
        for (const op of [...draft.list]) {
          const spec = specs.get(op.id);
          const done = op.status === 'inFlight' && (spec?.echo(snapshot) ?? false);
          if (done) {
            const index = draft.list.indexOf(op);
            if (index >= 0) {
              retired.push(op);
              draft.list.splice(index, 1);
            }
          }
        }
      });
      for (const op of retired) {
        captureMutationEcho({
          kind: op.kind,
          ms: Date.now() - op.at,
          ok: true,
          remote: !!op.remote,
        });
        if (!op.remote) specs.get(op.id)?.telemetry?.();
        cancelRetry(op.id);
      }
      resolveRetired(retired, snapshot);
    }
    // Reads lag writes: keepSet still shadows this pass's retirements —
    // release those guards by hand so the durable state wins again.
    const keep = keepSet();
    for (const id of retiring) keep.delete(id);
    // #230 — unless a LIVE op still holds a released id: a follow-up
    // queued behind the retired create guards the provisional row through
    // the identity swap this merge is about to fold. The stale read
    // serving this pass already carries its (guard-extended) entry.
    const retiredIds = new Set(retired.map((op) => op.id));
    for (const op of ops.list) {
      if (retiredIds.has(op.id) || op.status !== 'inFlight') continue;
      for (const id of [...op.guards, ...op.tempIds]) {
        if (retiring.has(id)) keep.add(id);
      }
    }
    // The entity store lands BEFORE the view merge: selectors reading it
    // see the rows in the same pass the view that carries them renders.
    // The source's LOADING placeholder (the `empty` seed) is not a
    // durable emission — it would wipe nothing but means nothing; skip it.
    if (ingest && snapshot !== empty) ingest(snapshot);
    setView((draft) => {
      merge(draft, snapshot, keep);
    });
  }

  /** A retired create's echo resolved the durable ids its temp ids
   *  minted — its `resolveIds`, read off the retiring snapshot. Hand
   *  them to the follow-ups parked on those ids, and fail follow-ups
   *  parked on ids the retirement never resolved: their create is gone
   *  and with it the only path to a sendable id (#230). */
  function resolveRetired(retired: PendingOp[], snapshot: S) {
    let unresolved: string[] = [];
    for (const op of retired) {
      if (op.tempIds.length === 0) continue;
      const resolved = specs.get(op.id)?.resolveIds?.(snapshot) ?? {};
      for (const tempId of op.tempIds) {
        const durableId = resolved[tempId];
        if (durableId) rememberResolved(tempId, durableId);
        else unresolved.push(tempId);
      }
    }
    pump();
    if (unresolved.length > 0) failAwaiting(unresolved, 'Timed out');
  }

  /** Dispatch parked follow-ups whose awaited ids have all resolved. */
  function pump() {
    if (parked.size === 0) return;
    for (const [opId, spec] of [...parked]) {
      const awaited = spec.awaits ?? [];
      if (!awaited.every((tempId) => resolvedIds.has(tempId))) continue;
      parked.delete(opId);
      // Superseded or dismissed while parked: the newest intent owns
      // the write — the parked entry goes quietly.
      const op = ops.list.find((entry) => entry.id === opId);
      if (!op || op.status !== 'inFlight') continue;
      dispatchOp(opId, spec);
    }
  }

  /** A create failed, went stale, or had its prediction dropped: the
   *  follow-ups parked on its temp ids can never resolve a sendable id —
   *  fail them with the cause so their optimistic applies revert instead
   *  of parking forever (#230). */
  function failAwaiting(tempIds: string[], message: string, code?: ErrorCode) {
    if (tempIds.length === 0 || parked.size === 0) return;
    let reverted = false;
    for (const [opId, spec] of [...parked]) {
      if (!(spec.awaits ?? []).some((tempId) => tempIds.includes(tempId))) continue;
      parked.delete(opId);
      setOps((draft) => {
        const op = draft.list.find((entry) => entry.id === opId);
        if (op && op.status === 'inFlight') {
          op.status = 'failed';
          op.error = message;
          op.code = code;
        }
      });
      // The follow-up's own prediction reverts with the create (#121).
      markReverted([...(spec.guards ?? []), ...(spec.tempIds ?? [])]);
      reverted = true;
    }
    // The view converges on the next emission pass (guards are gone).
    if (reverted) requestReplay();
  }

  // ── mutation entry point ──────────────────────────────────────────────
  /** The apply+guards half of mutate, shared with provisional remote ops. */
  function enter(spec: OpSpec<S>, id: string, remote: boolean): void {
    specs.set(id, spec);
    // #121 — the human summary is evaluated BEFORE the local apply: the
    // view still holds the old values, so a rename summary can name them.
    const summary = spec.describe?.();
    // 1. Instant local apply — nothing waits on this.
    setView((draft) => {
      spec.apply(draft);
    });
    // 2. Queue with guards. An in-flight op on the same entity is
    //    SUPERSEDED: its server call still lands, but the newest intent
    //    owns the guard — sequential drags never wedge on the first one.
    //    EXCEPT a create this op AWAITS: a follow-up (an edit/delete on
    //    the provisional row) shares the create's temp id as its guard,
    //    which is a queueing link, not an alternative write — the create
    //    must survive to mint the id the follow-up sends (#230).
    setOps((draft) => {
      const shared = new Set([...(spec.guards ?? []), ...(spec.tempIds ?? [])]);
      const awaited = new Set(spec.awaits ?? []);
      const superseded: string[] = [];
      // #144 — a queued write this op does not replace stays queued: a
      // rename followed by a drag must send both.
      const keepsQueued = (entryId: string) => {
        // A teammate's relayed op never replaces a write still waiting
        // out a retry (#145): the server has not taken it yet.
        if (remote && retrying.has(entryId)) return true;
        const older = specs.get(entryId)?.writes;
        if (!older) return false;
        // Nor one that has not been sent at all: held for the drain, or
        // parked behind the create it waits on.
        if (remote) return held.has(entryId) || parked.has(entryId) || resumed.has(entryId);
        return !older.every((field) => spec.writes?.includes(field));
      };
      const survivors = draft.list.filter(
        (entry) =>
          !(
            entry.status === 'inFlight' &&
            [...entry.guards, ...entry.tempIds].some((id) => shared.has(id)) &&
            !entry.tempIds.some((id) => awaited.has(id)) &&
            !keepsQueued(entry.id)
          ),
      );
      for (const entry of draft.list) if (!survivors.includes(entry)) superseded.push(entry.id);
      // A superseded held op (#144) never dispatches — the newest intent
      // owns the write; its persisted record is the controller's to drop.
      // Same for an op waiting out a retry backoff (#145): its pending
      // re-send belongs to the dropped intent, not the new one.
      for (const id of superseded) {
        held.delete(id);
        cancelRetry(id);
      }
      draft.list = survivors;
      survivors.push({
        id,
        kind: spec.kind,
        guards: spec.guards ?? [],
        tempIds: spec.tempIds ?? [],
        status: 'inFlight',
        at: Date.now(),
        ...(summary !== undefined ? { summary } : {}),
        ...(remote ? { remote: true } : {}),
      });
    });
  }

  function mutate(spec: OpSpec<S>, id?: string): string {
    // #144 — the persisted outbox needs the op id BEFORE dispatch (the
    // record is written under it), so a caller may supply one.
    const opId = id ?? crypto.randomUUID();
    enter(spec, opId, false);
    dispatchOp(opId, spec);
    return opId;
  }

  /** #144 — the rehydrate path: enter under the STORED id, no dispatch. */
  function replay(spec: OpSpec<S>, id: string): void {
    enter(spec, id, false);
    held.add(id);
  }

  /** #144 — dispatch a held op (the outbox drain, in queue order). */
  function resume(opId: string): boolean {
    if (!held.has(opId)) return false;
    const spec = specs.get(opId);
    const op = ops.list.find((entry) => entry.id === opId);
    if (!spec || !op || op.status !== 'inFlight' || !spec.send) {
      held.delete(opId);
      return false;
    }
    held.delete(opId);
    resumed.add(opId);
    dispatchOp(opId, spec);
    return true;
  }

  /** #256 — fail a HELD op from the outside (its record was refused
   *  elsewhere): never dispatched here, so park/fail callbacks of its
   *  own never run. Mark failed + revert + surface, exactly like a
   *  send failure's tail. */
  function failHeld(opId: string, message: string): void {
    const spec = specs.get(opId);
    const op = ops.list.find((entry) => entry.id === opId);
    if (!spec || !op || op.status !== 'inFlight' || !held.has(opId)) return;
    held.delete(opId);
    cancelRetry(opId);
    const failed = ops.list.find((entry) => entry.id === opId);
    if (failed) {
      captureMutationEcho({
        kind: failed.kind,
        ms: Date.now() - failed.at,
        ok: false,
        remote: false,
      });
      captureOpFailed({ kind: failed.kind, code: null });
      markReverted([...failed.guards, ...failed.tempIds]);
    }
    setOps((draft) => {
      const entry = draft.list.find((item) => item.id === opId);
      if (entry && entry.status === 'inFlight') {
        entry.status = 'failed';
        entry.error = message;
      }
    });
    failAwaiting([...(spec.tempIds ?? [])], message);
    requestReplay();
  }

  /** The durable ids of a spec's awaited temp ids, keyed by those temp
   *  ids. Complete whenever this runs — dispatch parks the op until
   *  every awaited id either resolved or was never provisional. */
  function resolvedArgs(spec: OpSpec<S>): Record<string, string> {
    const resolved: Record<string, string> = {};
    for (const tempId of spec.awaits ?? []) {
      const durableId = resolvedIds.get(tempId);
      if (durableId) resolved[tempId] = durableId;
    }
    return resolved;
  }

  /** Awaited ids still being minted by a LIVE create — the only ids a
   *  follow-up parks on. An id that is neither resolved nor live was
   *  never provisional (or its create already failed): the op dispatches
   *  immediately and its send passes the id through. */
  function pendingCreates(tempIds: string[]): string[] {
    const live = new Set<string>();
    for (const op of ops.list) {
      if (op.status !== 'inFlight') continue;
      for (const id of op.tempIds) live.add(id);
    }
    return tempIds.filter((id) => !resolvedIds.has(id) && live.has(id));
  }

  /** Fire an op — or park it behind the create still minting its id
   *  (#230). ACK/timeout handling never blocks the caller. The sweep arm
   *  after an ACK is ACK_TIMEOUT_MS for a fresh op; a RETRY passes
   *  RETRY_SWEEP_MS (its write may already be durable — see the
   *  constant). */
  function dispatchOp(id: string, spec: OpSpec<S>, sweepDelayMs = ACK_TIMEOUT_MS): void {
    const send = spec.send;
    if (!send) return; // defensive: local ops always carry a send
    if (pendingCreates(spec.awaits ?? []).length > 0) {
      parked.set(id, spec);
      return;
    }
    // The guard must follow the identity swap: after the create's echo
    // adopts the durable id onto the provisional row, that row answers
    // to the NEW id — hold both until this op retires, or the merge
    // would hand the row to the durable snapshot mid-flight.
    const swapped = [...(spec.awaits ?? [])]
      .map((tempId) => resolvedIds.get(tempId))
      .filter((guard): guard is string => !!guard)
      .filter((guard) => !(spec.guards ?? []).includes(guard));
    if (swapped.length > 0) {
      setOps((draft) => {
        const op = draft.list.find((entry) => entry.id === id);
        if (op && op.status === 'inFlight') op.guards = [...op.guards, ...swapped];
      });
    }
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      // #144 — a transport-level failure with a durable record behind
      // the op: HOLD it instead of failing. The local apply stays (the
      // edit is still the user's intent, visibly pending), the guard
      // holds, and the outbox drain re-dispatches when connectivity
      // returns. No timeout runs while held (the sweep skips held ops).
      // A SUPERSEDED op never parks — it is no longer in the list, so
      // the newer intent owns the write and the drain must not resurrect
      // the dropped one.
      if (spec.parkOnTransport?.(error) && ops.list.some((entry) => entry.id === id)) {
        settled = true;
        clearTimeout(timeout);
        held.add(id);
        return;
      }
      // #145 — classify before failing. A retryable failure (a network
      // blip, a 5xx, a rate limit) of an idempotent write does not
      // fail: the op stays in flight (visibly pending, guard held,
      // local apply kept — no toast, no revert) and re-sends on the
      // backoff schedule, floored at the server's own window when a
      // RATE_LIMITED raise carried one. Everything else — and any
      // failure of a write that is NOT safe to repeat — is terminal
      // and fails the op at once below.
      const verdict = classifyFailure(error);
      if (verdict.retryable && spec.idempotent) {
        const op = ops.list.find((entry) => entry.id === id);
        if (op && op.status === 'inFlight') {
          settled = true;
          clearTimeout(timeout);
          // Read the count before cancelRetry drops the entry.
          const attempts = (retrying.get(id)?.attempts ?? 0) + 1;
          cancelRetry(id);
          const delay = Math.max(backoffDelayMs(attempts), verdict.retryAfterMs ?? 0);
          retrying.set(id, {
            attempts,
            timer: setTimeout(() => {
              // The op may have left the list while the timer ran
              // (echo retired it, or a newer intent superseded it) —
              // its cleanup already cancelled this timer, but a
              // retired-then-reused id is still guarded here.
              const still = ops.list.find((entry) => entry.id === id);
              if (!still || still.status !== 'inFlight' || !specs.get(id)) return;
              // The sweep ages an op from its latest send: a long backoff
              // must not make the attempt that lands look stale at once.
              setOps((draft) => {
                const entry = draft.list.find((item) => item.id === id);
                if (entry) entry.at = Date.now();
              });
              dispatchOp(id, spec, RETRY_SWEEP_MS);
            }, delay),
          });
          return;
        }
      }
      settled = true;
      // No longer waiting to retry: a manual retry() must work again.
      cancelRetry(id);
      const message = errorMessage(error);
      // The catalogue code when the server raised one (#120) — the toast
      // keys its hint and retry offer on it.
      const code = errorCodeOf(error) ?? undefined;
      // The failed mutation_echo — a failed write is a budget sample too.
      const failed = ops.list.find((entry) => entry.id === id);
      if (failed) {
        captureMutationEcho({
          kind: failed.kind,
          ms: Date.now() - failed.at,
          ok: false,
          remote: false,
        });
        // The failure itself (#121): the op KIND and its catalogue code
        // only — never the summary or the message, both carry user text.
        captureOpFailed({ kind: failed.kind, code: code ?? null });
        // The revert is about to restore the durable state — flash the
        // entities where they reappear (#121).
        markReverted([...failed.guards, ...failed.tempIds]);
      }
      // Mark failed (guards drop via status) and re-merge: the durable
      // state wins again for this op's entities — that IS the revert.
      setOps((draft) => {
        const op = draft.list.find((entry) => entry.id === id);
        if (op && op.status === 'inFlight') {
          op.status = 'failed';
          op.error = message;
          op.code = code;
        }
      });
      // A failed create takes its parked follow-ups with it — the ids
      // they wait on will never mint (#230).
      failAwaiting([...(spec.tempIds ?? [])], message, code);
      requestReplay();
    };

    const timeout = setTimeout(() => fail(new Error('Timed out')), ACK_TIMEOUT_MS);
    send(resolvedArgs(spec)).then(
      (ack) => {
        settled = true;
        clearTimeout(timeout);
        // The write landed, so the sweep may watch its echo again.
        cancelRetry(id);
        // A create's ACK often carries the minted row — resolve its
        // follow-ups now, a round-trip before the echo would (#230).
        let resolved = false;
        for (const [tempId, durableId] of Object.entries(spec.resolveAck?.(ack) ?? {})) {
          if (durableId) {
            rememberResolved(tempId, durableId);
            resolved = true;
          }
        }
        if (resolved) pump();
        // ACK: the guard holds only until the echo retires it; the sweep
        // makes sure a lost echo can't wedge the view behind a stale guard.
        setTimeout(() => sweep(), sweepDelayMs);
        // Echo safety net: if the live stream doesn't deliver the echo
        // within the grace window (realtime can die silently), fetch the
        // durable snapshot directly and feed it — a landed write retires
        // immediately instead of surfacing a false failure.
        setTimeout(() => void refreshNow(), ECHO_GRACE_MS);
      },
      (error: unknown) => fail(error),
    );
  }

  // ── provisional (relayed) ops ─────────────────────────────────────────
  /** Relay ids seen recently — a broadcast can be re-delivered. */
  const seenRemote: string[] = [];
  const seenRemoteSet = new Set<string>();
  const rememberRemote = (id: string) => {
    seenRemote.push(id);
    seenRemoteSet.add(id);
    if (seenRemote.length > 512) seenRemoteSet.delete(seenRemote.shift() as string);
  };

  function applyRemote(spec: OpSpec<S>, opId: string): string | null {
    if (seenRemoteSet.has(opId)) return null; // duplicate relay
    rememberRemote(opId);
    enter(spec, opId, true);
    // No send, no ACK, no timeout: the AUTHOR owns the write and its
    // failure handling. Retirement is the echo; the TTL sweep below is
    // the safety net for an author that vanished mid-write.
    return opId;
  }

  function failRemote(opId: string): void {
    const tempIds = [...(ops.list.find((entry) => entry.id === opId)?.tempIds ?? [])];
    setOps((draft) => {
      const index = draft.list.findIndex((entry) => entry.id === opId);
      if (index >= 0 && draft.list[index].remote && draft.list[index].status === 'inFlight') {
        draft.list.splice(index, 1);
      }
    });
    specs.delete(opId);
    // The prediction reverts on the next emission pass (guards released);
    // a follow-up parked behind it can never send — release it too (#230).
    failAwaiting(tempIds, 'Timed out');
    requestReplay();
  }

  /** Retire in-flight ops whose echo landed outside a snapshot pass, and
   *  flag guards that have been stuck far too long. Provisional (relayed)
   *  ops that never echo are dropped SILENTLY at their TTL — the author
   *  owns the failure; receivers just fall back to the durable state. */
  function sweep() {
    const current = [...ops.list];
    const retiring: string[] = [];
    const stale: string[] = [];
    const expiredRemote: string[] = [];
    for (const op of current) {
      if (op.status !== 'inFlight') continue;
      const spec = specs.get(op.id);
      if (spec?.echo(lastDurable)) {
        retiring.push(...op.guards, ...op.tempIds);
      } else if (op.remote) {
        if (Date.now() - op.at > REMOTE_TTL_MS) expiredRemote.push(op.id);
      } else if (
        !parked.has(op.id) &&
        !held.has(op.id) &&
        !retrying.has(op.id) &&
        Date.now() - op.at > ACK_TIMEOUT_MS * 4
      ) {
        // Stale = ACK'd (or wedged) but the echo never landed. A PARKED
        // follow-up is neither — it never sent, so nothing of ITS own can
        // time out; it fails with its create through failAwaiting below,
        // which also gives it the cause message this branch omits.
        stale.push(op.id);
      }
    }
    if (retiring.length > 0 || stale.length > 0 || expiredRemote.length > 0) {
      if (retiring.length > 0) {
        const retired: PendingOp[] = [];
        setOps((draft) => {
          for (const op of [...draft.list]) {
            const spec = specs.get(op.id);
            if (op.status === 'inFlight' && spec?.echo(lastDurable)) {
              const index = draft.list.indexOf(op);
              if (index >= 0) {
                retired.push(op);
                draft.list.splice(index, 1);
              }
            }
          }
        });
        for (const op of retired) {
          captureMutationEcho({
            kind: op.kind,
            ms: Date.now() - op.at,
            ok: true,
            remote: !!op.remote,
          });
          if (!op.remote) specs.get(op.id)?.telemetry?.();
          cancelRetry(op.id);
        }
        // A create that retired off-stream still minted its ids — its
        // parked follow-ups dispatch against them (#230).
        resolveRetired(retired, lastDurable);
      }
      if (stale.length > 0) {
        setOps((draft) => {
          for (const entry of draft.list) {
            if (stale.includes(entry.id) && entry.status === 'inFlight') {
              entry.status = 'failed';
            }
          }
        });
        for (const id of stale) {
          const op = current.find((entry) => entry.id === id);
          cancelRetry(id);
          if (op) {
            captureMutationEcho({
              kind: op.kind,
              ms: Date.now() - op.at,
              ok: false,
              remote: false,
            });
            captureOpFailed({ kind: op.kind, code: op.code ?? null });
            markReverted([...op.guards, ...op.tempIds]);
          }
        }
        // A create stuck this long will never mint — release its parked
        // follow-ups instead of leaving them queued behind a dead op.
        failAwaiting(
          stale.flatMap((id) => current.find((op) => op.id === id)?.tempIds ?? []),
          'Timed out',
        );
      }
      if (expiredRemote.length > 0) {
        setOps((draft) => {
          draft.list = draft.list.filter(
            (entry) =>
              !(entry.remote && expiredRemote.includes(entry.id) && entry.status === 'inFlight'),
          );
        });
        for (const id of expiredRemote) specs.delete(id);
        failAwaiting(
          expiredRemote.flatMap((id) => current.find((op) => op.id === id)?.tempIds ?? []),
          'Timed out',
        );
      }
      // The view converges on the next emission pass (guards are gone).
      requestReplay();
    }
  }

  /** Retry a failed op's server call (the local change is still applied —
   *  a successful echo retires it through the normal merge path). A
   *  follow-up whose create is still pending re-parks; one whose create
   *  has since minted sends the resolved id (#230). */
  function retry(opId: string) {
    const spec = specs.get(opId);
    if (!spec) return;
    if (!spec.send) return; // provisional relay — nothing to re-send here
    // #145 — an op already waiting out a backoff is in flight with its
    // change applied; re-entering it would double-apply (a create would
    // push a second temp row). Nothing to do.
    if (retrying.has(opId)) return;
    setOps((draft) => {
      const op = draft.list.find((entry) => entry.id === opId);
      if (op) {
        op.status = 'inFlight';
        op.error = undefined;
        op.code = undefined;
        op.at = Date.now();
      }
    });
    resumed.add(opId);
    // The revert undid the local change on failure — re-apply it.
    setView((draft) => {
      spec.apply(draft);
    });
    // The retried write may already be durable (a transport-level first
    // failure) — arm the LOST-ECHO check fast, not the full ACK window.
    dispatchOp(opId, spec, RETRY_SWEEP_MS);
  }

  /** Dismiss a failed op (its revert already ran). */
  function dismiss(opId: string) {
    const tempIds = [...(ops.list.find((entry) => entry.id === opId)?.tempIds ?? [])];
    setOps((draft) => {
      const index = draft.list.findIndex((entry) => entry.id === opId);
      if (index >= 0) draft.list.splice(index, 1);
    });
    specs.delete(opId);
    held.delete(opId);
    cancelRetry(opId);
    // Defensive: a live create dismissed out from under a parked
    // follow-up leaves it queued behind an op that no longer exists.
    failAwaiting(tempIds, 'Timed out');
    requestReplay();
  }

  return {
    view: () => view,
    status,
    sessionExpired,
    resolved: () => resolved(),
    ops: () => ops.list,
    failed: () => ops.list.filter((op) => op.status === 'failed' && !op.remote),
    saving: () => ops.list.some((op) => op.status === 'inFlight' && !op.remote),
    mutate,
    replay,
    resume,
    failHeld,
    applyRemote,
    failRemote,
    retry,
    dismiss,
    refresh: refreshNow,
    isSaving: (entityId: string) =>
      ops.list.some((op) => op.status === 'inFlight' && !op.remote && op.guards.includes(entityId)),
    /** A locally created entity whose real id hasn't been echoed yet —
     *  local or provisional (the shimmer marks not-yet-durable rows). */
    isTemp: (entityId: string) =>
      ops.list.some((op) => op.status === 'inFlight' && op.tempIds.includes(entityId)),
    reverted: (entityId: string) => Boolean(reverted.ids[entityId]),
  };
}
