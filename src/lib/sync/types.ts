// The sync engine's shared vocabulary (#137 split): the op spec an op
// registry hands the engine, the pending-op record the surfaces render,
// the engine's own surface, and the entity guard ids the fold keys on.

import type { ErrorCode } from '../errors/catalogue';

export type SyncStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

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
  /** #267 — one place per failure: true when this op's send is a
   *  QUEUED re-send (the change already waited in the durable queue —
   *  a re-send after a park, or a replayed record). A terminal server
   *  refusal then retires the op QUIETLY: the revert still runs, but
   *  the op never reaches `failed()`, so no toast and no tray line —
   *  the queue panel owns the message. Absent/false → the refusal is
   *  the author's screen's (the toast), exactly as before. */
  requeuedSend?: () => boolean;
}

/** Guard id for the board's own row (name etc.). */
export const BOARD_ENTITY = 'board';
/** Guard id for this viewer's effective access on the open board — an
 *  access-change op holds it provisionally until the durable echo flips
 *  the snapshot's value (the viewer↔editor switch). */
export const ACCESS_ENTITY = 'my-access';

// ── entity-keyed guard keys (#134, L3 rule 6) ──────────────────────────
// A guard names the STORE ROW the in-flight write owns (L2), so a
// snapshot whose read predates the op's write cannot revert it (#243).
// Rows the entity store carries guard under their `type:id` key — the
// same shape the cache and the workspace registry already use. Surfaces
// still snapshot-shaped (the board's own row, access, members, chat)
// keep their raw sentinel keys until their surface switch. Temp ids
// stay raw too: they mint identities — the view's provisional row
// answers to the temp id, and the store never carries one — and the
// dispatch's identity swap re-keys the guard when the durable id lands.

/** The guard key for a card row (`card:<id>`). */
export const cardGuard = (id: string) => `card:${id}`;
/** The guard key for a list row (`list:<id>`). */
export const listGuard = (id: string) => `list:${id}`;
/** The guard key for a tag row (`tag:<id>`) — the workspace registry
 *  mints it for `tag-changed` ops (#134 slice 3): the tag pages and the
 *  members page read the store's tag rows, so a rename's guard names
 *  the store row like every other converted entity. */
export const tagGuard = (id: string) => `tag:${id}`;
/** The raw entity id a guard names: an entity key drops its `type:`
 *  prefix; a raw key (temp ids, `board`, chat message ids) is its own
 *  name. The surface-facing lookups (`isSaving`/`reverted`) compare on
 *  raw ids, so callers never see the key shape. */
export const guardEntity = (guard: string) => {
  const at = guard.indexOf(':');
  return at === -1 ? guard : guard.slice(at + 1);
};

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
  /** The user removed this change from the offline queue: it leaves
   *  the list and the view, with no failure and no toast. A no-op for an
   *  id this engine does not hold. */
  cancel: (opId: string) => void;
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
