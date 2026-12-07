// The engine's shared state, threaded explicitly to the split modules
// (#137): one object per engine instance, built in engine.ts. The
// modules call each other THROUGH it at call time — the wiring assigns
// the cross-module functions after the factories return, and nothing
// runs until an effect, a timer or a user action fires. Deliberately a
// wide interface: it is the exact closure state createEngineBody used
// to share, made visible instead of lexical.

import type { ErrorCode } from '../errors/catalogue';
import type { OpSpec, PendingOp } from './types';

/** #145 — one op's retry-backoff entry: attempts so far, the armed timer. */
export interface RetryEntry {
  attempts: number;
  timer: ReturnType<typeof setTimeout>;
}

/** A store setter seen through the draft-updater calls the engine makes
 *  (Solid's SetStoreFunction accepts a `(draft) => T | void` function;
 *  every engine write is the void kind). */
type DraftSetter<T> = (fn: (draft: T) => void) => void;

export interface SyncContext<S extends object> {
  // ── the engine's options, verbatim ───────────────────────────────────
  empty: S;
  clone: (snapshot: S) => S;
  merge: (draft: S, snapshot: S, keep: ReadonlySet<string>) => void;
  ingest?: (snapshot: S, keep: ReadonlySet<string>) => void;

  // ── stores and per-engine registries ─────────────────────────────────
  setView: DraftSetter<S>;
  ops: { list: PendingOp[] };
  setOps: DraftSetter<{ list: PendingOp[] }>;
  specs: Map<string, OpSpec<S>>;
  /** Terminally failed ops: their guards are released at once (#321). */
  refused: Set<string>;
  /** #230 — follow-ups parked behind a create still minting their id. */
  parked: Map<string, OpSpec<S>>;
  /** #144 — in-flight ops with NO server call running (replayed or
   *  transport-parked); only the drain dispatches them. */
  held: Set<string>;
  /** #257 — held ops sent again; their answer must reach the user. */
  resumed: Set<string>;
  /** #145 — ops waiting out a retry backoff. */
  retrying: Map<string, RetryEntry>;
  /** #230 — a create's temp id → the durable id its echo/ACK minted. */
  resolvedIds: Map<string, string>;
  rememberResolved: (tempId: string, durableId: string) => void;
  /** #121 — the revert flash window. */
  markReverted: (ids: string[]) => void;
  /** The freshest durable snapshot — written by the merge pass in
   *  engine.ts, read by the sweep in engine-sweep.ts. */
  lastDurable: S;

  // ── cross-module calls (late-bound through this object) ──────────────
  /** Re-merge the last durable snapshot under the current guard set. */
  requestReplay: () => void;
  /** Best-effort durable re-fetch → feed (engine-stream.ts). */
  refreshNow: () => Promise<void>;
  /** The apply+guards half of mutate (engine.ts). */
  enter: (spec: OpSpec<S>, id: string, remote: boolean) => void;
  /** Fire an op — or park it behind a pending create (engine-dispatch.ts). */
  dispatchOp: (id: string, spec: OpSpec<S>, sweepDelayMs?: number) => void;
  /** The 5s sweep (engine-sweep.ts). */
  sweep: () => void;
  /** Dispatch parked follow-ups whose awaited ids resolved (engine.ts). */
  pump: () => void;
  /** Fail follow-ups parked on ids that can never mint (engine.ts). */
  failAwaiting: (tempIds: string[], message: string, code?: ErrorCode) => void;
  /** Hand a retired create's minted ids to its follow-ups (engine.ts). */
  resolveRetired: (retired: PendingOp[], snapshot: S) => void;
  /** Kill an op's backoff timer (engine.ts, next to the registry). */
  cancelRetry: (id: string) => void;
  /** Dismiss a failed op (engine.ts). */
  dismiss: (opId: string) => void;
}
