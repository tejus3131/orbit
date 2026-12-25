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
// Solid 2 discipline the engine follows (learned the hard way):
//   * Reads lag writes — the engine never reads a store right after
//     writing it; retirement decisions are made from data read BEFORE any
//     write, and re-merges use explicit guard-release sets.
//   * The view store is written ONLY from reactive effect contexts (the
//     merge paths below); async continuations (server ACK/NACK) touch the
//     ops store and signals, then request a merge through a signal.
//   * Store setters take draft functions (no path setters).
//
// Split by card #137, one concern per module under src/lib/sync/:
//   engine-timings.ts  — the clocks (ACK window, poll, sweep, TTLs)
//   engine-stream.ts   — the durable source: the replayable generator,
//                        the feed slot, the status mapping, the lifetime
//   engine-dispatch.ts — the send path: dispatchOp, ACK/timeout, the
//                        transport park (#144), the backoff (#145), retry
//   engine-sweep.ts    — the provisional relays (applyRemote/failRemote)
//                        and the 5s sweep
// This file keeps the state, the merge pass and the mutation entry
// points, and wires the modules through one context (engine-context.ts)
// whose members the modules resolve at call time.

import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  flush,
  onCleanup,
  onSettled,
  snapshot as plain,
  type Accessor,
} from 'solid-js';
import { isServer } from '@solidjs/web';

import { captureMutationEcho } from '../telemetry';
import { swOutboxChanged } from '../sw-update';
import type { ErrorCode } from '../errors/catalogue';
import { setPendingTotal } from './pending-count';
import { createEngineDispatch } from './engine-dispatch';
import { createEngineSweep } from './engine-sweep';
import { createEngineStream } from './engine-stream';
import { POLL_MS, SWEEP_MS } from './engine-timings';
import type { SyncContext } from './engine-context';
import { guardEntity } from './types';
import type { Engine, OpSpec, PendingOp } from './types';

// ── the global outbox registry (the SW update flow's counter) ─────────────
// Each engine reports its own in-flight count; the update decision reads
// the SUM. Module-level: engines are created per page/surface, and the
// "safe to update" moment is when NO engine holds edits.
let engineSeq = 0;
const enginePending = new Map<number, number>();

/**
 * The generic outbox engine over any snapshot shape: instant local apply,
 * guard-based local-wins-until-echo, replay-based guard release. The board
 * page and the dashboard's board list run this same machinery.
 */
export function createEngine<S extends object>(options: {
  /** May return a promise (the pull awaits it): a source whose arm
   *  depends on an async evaluation (the board surface's flag, #289)
   *  resolves before the stream consumes it — one source per
   *  generation, never re-created. */
  streamSource: (key: string) => AsyncIterable<S> | Promise<AsyncIterable<S>>;
  key: Accessor<string>;
  empty: S;
  /** Fold the durable snapshot into the view. `keep` = entities to protect. */
  merge: (draft: S, snapshot: S, keep: ReadonlySet<string>) => void;
  /** Fresh-identity copy of a snapshot (replay passes need one). */
  clone: (snapshot: S) => S;
  /** Normalize a durable snapshot into the L2 entity store (ADR-1) on
   *  EVERY durable emission. `keep` = the in-flight guard set (#243): a
   *  guarded row is NEWER than this snapshot's — the protection the view
   *  merge already gets. Absent when the shape has no entity projection. */
  ingest?: (snapshot: S, keep: ReadonlySet<string>) => void;
  /** Runs on every durable emission before anything reads it: the place
   *  to refuse rows older than ones already seen (newest-cards.ts). */
  admit?: (snapshot: S) => S;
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
    options.admit,
  );
}

function createEngineBody<S extends object>(
  streamSource: (key: string) => AsyncIterable<S> | Promise<AsyncIterable<S>>,
  boardId: Accessor<string>,
  empty: S,
  merge: (draft: S, snapshot: S, keep: ReadonlySet<string>) => void,
  clone: (snapshot: S) => S,
  wireStatus?: () => string,
  refresh?: () => Promise<S>,
  ingest?: (snapshot: S, keep: ReadonlySet<string>) => void,
  admit?: (snapshot: S) => S,
): Engine<S> {
  // ── resolution + the durable source (engine-stream.ts) ────────────────
  // Declared before the stream: the stream's reconnect gate (#254/#260)
  // reads it untracked. Resolved flips on the first real emission (live
  // or cache-seeded) — never on the source's LOADING seed, which is the
  // same `empty` reference the engine was seeded with. It is what
  // separates "still resolving" from "genuinely empty": the dashboard's
  // empty state waits for it (#234).
  const [resolved, setResolved] = createSignal(false);

  const stream = createEngineStream({
    streamSource,
    boardId,
    clone,
    wireStatus,
    refresh,
    resolved: () => resolved(),
  });

  // Lazy: the source's pull starts on the first read — and that first read
  // is deferred to the settle below. An eager pull races the hydration
  // adoption: the $R write lands while the generator's first value is in
  // flight, the dirty-skip drops that landing (and with it the callback
  // that continues the pull), and the stream silently stops. Starting
  // post-settle means landings hit a clean node — deterministic.
  const streamMemo = createMemo(() => stream.replayable(), { loadingValue: empty, lazy: true });
  const durable = createMemo<S>(() => streamMemo(), { lazy: true });

  // ── state ────────────────────────────────────────────────────────────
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
  // Guards are entity keys (#134): the flash registry keys on the RAW
  // entity id the surfaces look up (`engine.reverted(cardId)`), so each
  // key decodes on its way in — a raw key (temp ids, sentinels) is its
  // own name.
  const markReverted = (ids: string[]) => {
    const fresh = ids.map(guardEntity).filter((id) => id !== '' && !reverted.ids[id]);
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
    // #145 — a pending backoff timer must never re-dispatch into a
    // dead engine (its send would fire a network call after the
    // route left).
    for (const entry of retrying.values()) clearTimeout(entry.timer);
    retrying.clear();
  });
  // Async continuations request a re-merge through this signal, carrying
  // the guard set to release (reads lag writes, so a re-merge can never
  // re-read the ops store to learn which guards just dropped); the merge
  // itself always runs in the effect below — the context where view writes
  // reliably land.

  const specs = new Map<string, OpSpec<S>>();
  /** Ops that failed for good. A plain set on purpose: the `failed`
   *  status is a store write, which the revert's own merge may not read
   *  yet, and a guard still held there keeps the refused value (#321). */
  const refused = new Set<string>();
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

  // ── the split modules' shared context (#137) ──────────────────────────
  // The state above (plus the hoisted functions below) is what the three
  // engine-*.ts modules used to reach lexically; it now travels on this
  // object. The cross-module calls resolve at call time — the factories
  // wire dispatchOp and sweep right after this block, and nothing runs
  // until an effect, a timer or a user action fires.
  const ctx = {
    empty,
    clone,
    merge,
    ingest,
    setView,
    ops,
    setOps,
    specs,
    refused,
    parked,
    held,
    resumed,
    retrying,
    resolvedIds,
    rememberResolved,
    markReverted,
    lastDurable: empty,
    enter,
    dismiss,
    pump,
    failAwaiting,
    resolveRetired,
  } as SyncContext<S>;

  /**
   * Re-merge the last durable snapshot under the CURRENT guard set —
   * what failures (revert), dismissals and sweeps need. It feeds the
   * snapshot through the external slot rather than replaying it inline:
   * merges delivered by the feed branch commit from every resumption
   * context (the inline replay branch did not).
   */
  const requestReplay = () => {
    stream.feed(ctx.lastDurable);
  };
  ctx.requestReplay = requestReplay;
  ctx.cancelRetry = cancelRetry;
  ctx.refreshNow = stream.refreshNow;

  /** The queue as it is now, as plain data. The merge pass decides from it once
   *  and must not run again because the queue changed. */
  const opsNow = () => plain(ops).list;

  /** Entities protected right now (read before any write in the same pass). */
  const keepSet = () => {
    const keep = new Set<string>();
    for (const op of opsNow()) {
      if (op.status !== 'inFlight' || refused.has(op.id)) continue;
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
    if (refresh) timers.push(setInterval(() => void stream.refreshNow(), POLL_MS));
    // The sweep also retires/stales ops whose echoes missed the stream —
    // provisional TTLs and stuck local guards need it to ever fire.
    timers.push(setInterval(() => ctx.sweep(), SWEEP_MS));
    return () => {
      for (const timer of timers) clearInterval(timer);
    };
  });
  createEffect(
    () => (started() ? durable() : undefined),
    (emitted) => {
      if (emitted === undefined) return; // pre-settle: nothing to merge yet
      const snapshot = admit ? admit(emitted) : emitted;
      // The LOADING seed is not a durable answer (the same reference as
      // `empty`); only real emissions — cached or live — resolve the view.
      if (snapshot !== empty) setResolved(true);
      // The sweep retires against the freshest state — one variable, the
      // context's (engine-sweep.ts reads it).
      ctx.lastDurable = snapshot;
      const retiring = new Set<string>();
      for (const op of opsNow()) {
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
    for (const op of opsNow()) {
      if (retiredIds.has(op.id) || op.status !== 'inFlight') continue;
      for (const id of [...op.guards, ...op.tempIds]) {
        if (retiring.has(id)) keep.add(id);
      }
    }
    // The entity store lands BEFORE the view merge: selectors reading it
    // see the rows in the same pass the view that carries them renders.
    // The source's LOADING placeholder (the `empty` seed) is not a
    // durable emission — it would wipe nothing but means nothing; skip it.
    if (ingest && snapshot !== empty) ingest(snapshot, keep);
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
      ctx.dispatchOp(opId, spec);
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

  // ── wiring the split modules (#137) ───────────────────────────────────
  // dispatchOp and sweep are late-bound on the context: the modules call
  // each other through it, so factory order carries no significance.
  const dispatchCtrl = createEngineDispatch(ctx);
  const remoteCtrl = createEngineSweep(ctx);
  ctx.dispatchOp = dispatchCtrl.dispatchOp;
  ctx.sweep = remoteCtrl.sweep;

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

  /** #145 — cancel an op's armed backoff timer (the registry above is
   *  the single source of truth; the send path in engine-dispatch.ts
   *  reaches this through the context). */
  function cancelRetry(id: string) {
    const entry = retrying.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      retrying.delete(id);
    }
  }

  function mutate(spec: OpSpec<S>, id?: string): string {
    // #144 — the persisted outbox needs the op id BEFORE dispatch (the
    // record is written under it), so a caller may supply one.
    const opId = id ?? crypto.randomUUID();
    enter(spec, opId, false);
    ctx.dispatchOp(opId, spec);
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
    ctx.dispatchOp(opId, spec);
    return true;
  }

  /** The user removed this change from the offline queue. That is not a
   *  failure: the op leaves the list, the view re-merges and nothing is
   *  surfaced. Follow-ups parked behind a row it would have created go
   *  with it, just as quietly. */
  function cancel(opId: string): void {
    const op = ops.list.find((entry) => entry.id === opId);
    if (!op) return;
    const gone = new Set([opId]);
    const unminted = new Set(op.tempIds);
    for (const entry of ops.list) {
      if (!specs.get(entry.id)?.awaits?.some((id) => unminted.has(id))) continue;
      gone.add(entry.id);
      for (const id of entry.tempIds) unminted.add(id);
    }
    setOps((draft) => {
      draft.list = draft.list.filter((entry) => !gone.has(entry.id));
    });
    for (const id of gone) {
      specs.delete(id);
      held.delete(id);
      parked.delete(id);
      resumed.delete(id);
      cancelRetry(id);
    }
    requestReplay();
    // A board reopened offline has no stream left to carry that replay,
    // and the cancelled row would stay on screen: merge here as well.
    // The flush first, so the merge no longer sees the dropped guards.
    flush();
    if (ctx.lastDurable !== empty) applyWithRetire(ctx.lastDurable, new Set());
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
    status: stream.status,
    sessionExpired: stream.sessionExpired,
    resolved: () => resolved(),
    ops: () => ops.list,
    failed: () => ops.list.filter((op) => op.status === 'failed' && !op.remote),
    saving: () => ops.list.some((op) => op.status === 'inFlight' && !op.remote),
    mutate,
    replay,
    resume,
    cancel,
    applyRemote: remoteCtrl.applyRemote,
    failRemote: remoteCtrl.failRemote,
    retry: dispatchCtrl.retry,
    dismiss,
    refresh: stream.refreshNow,
    isSaving: (entityId: string) =>
      // Guards are entity keys (#134); the surface asks by raw id.
      ops.list.some(
        (op) =>
          op.status === 'inFlight' &&
          !op.remote &&
          op.guards.some((guard) => guardEntity(guard) === entityId),
      ),
    /** A locally created entity whose real id hasn't been echoed yet —
     *  local or provisional (the shimmer marks not-yet-durable rows). */
    isTemp: (entityId: string) =>
      ops.list.some((op) => op.status === 'inFlight' && op.tempIds.includes(entityId)),
    reverted: (entityId: string) => Boolean(reverted.ids[entityId]),
  };
}
