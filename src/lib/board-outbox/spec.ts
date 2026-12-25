// The board outbox's op specs (#144/#230/#257): how a board payload
// becomes an engine `OpSpec` — fresh (`cardOpSpec`), replayed
// (`replaySpec`), and the `expected` guard narrowing the #257 server
// comparison — plus the controller's public `BoardOutbox` type.
import type { BoardSnapshot } from '../boards';
import { linkKey } from '../card-links';
import {
  applyBoardOp,
  describeBoardOp,
  echoBoardOp,
  guardsFor,
  isIdempotentBoardOp,
  tempIdsFor,
  type BoardOpPayload,
} from '../board-ops';
import type { OpSpec } from '../sync';

export type BoardOutbox = {
  /** Wrap a fresh op: persists the record (queueable kinds) with its
   *  enqueue-time summary + expected state, and returns the engine
   *  spec with settle tracking + park-on-transport attached. */
  spec: (
    payload: BoardOpPayload,
    send: () => Promise<unknown>,
    opId: string,
    /** #256 — what the user saw when they acted (a move's previous
     *  list, an update's previous field values); #257's server-side
     *  conflict check consumes it. */
    expected?: unknown,
  ) => OpSpec<BoardSnapshot>;
  /** Run a drain pass now (connectivity flips and the retry timer do
   *  this in production; tests drive reconnection through it). */
  kick: () => void;
};

/** What an op writes (the engine's supersede rule): an update names its
 *  fields, so a priority change never drops a queued rename, and a list
 *  or board description change never drops a rename waiting to retry.
 * #256: a create names 'create' (a follow-up on the provisional row
 * parks behind it instead of superseding it), and each comment names
 * its OWN key — two comments on one card are two writes, neither may
 * drop the other. */
function writesFor(payload: BoardOpPayload): string[] | undefined {
  switch (payload.kind) {
    case 'create-card':
    case 'create-list':
      return ['create'];
    case 'move-card':
      return ['place'];
    case 'resolve-card':
      return ['resolved'];
    case 'mark-card': {
      // Two links are two writes: neither may drop the other.
      const { change } = payload;
      if ('release' in change) return ['claim'];
      return [`link:${linkKey('link' in change ? change.link.url : change.unlink)}`];
    }
    case 'update-card':
      return (['title', 'description', 'priority', 'tags', 'assignees'] as const).filter(
        (field) => payload[field] !== undefined,
      );
    case 'comment-created':
      return [`comment:${payload.clientOp}`];
    case 'update-list':
      return (['name', 'description', 'resolvesCards'] as const).filter(
        (field) => payload[field] !== undefined,
      );
    case 'move-list':
      return ['place'];
    case 'update-board':
      return (['name', 'description', 'accessDelegation'] as const).filter(
        (field) => payload[field] !== undefined,
      );
    default:
      return undefined;
  }
}

// ── the queue's plain sentences (#256) ──────────────────────────────────────
// boardQueueSentence moved to lib/board-queue-sentence.ts (#267: this
// file is under the file-size guard).

/** Build the full engine spec for a card payload — the same registry
 *  closures the live route assembles in runOp. The create carries the
 *  ACK/echo resolvers (#230's awaits machinery) so a provisional edit
 *  parked behind it dispatches the moment the durable id mints; the
 *  edit on a provisional row awaits its create instead of superseding
 *  it — the offline create+edit queue then drains in order (#144).
 *  `applyToStore` is the entity store's L1 decode (#134): the apply
 *  writes the view AND the store in the same pass, so a face resolving
 *  by id never lags the optimistic value. */
export function cardOpSpec(
  payload: BoardOpPayload,
  view: () => BoardSnapshot,
  send?: () => Promise<unknown>,
  applyToStore?: (payload: BoardOpPayload, now: string) => void,
): OpSpec<BoardSnapshot> {
  const awaits =
    payload.kind === 'update-card' && payload.awaitsCard ? [payload.awaitsCard] : undefined;
  const resolveAck =
    payload.kind === 'create-card'
      ? (ack: unknown) => {
          const durableId = typeof ack === 'string' ? ack : undefined;
          return durableId ? { [payload.tempId]: durableId } : {};
        }
      : undefined;
  const resolveIds =
    payload.kind === 'create-card'
      ? (durable: BoardSnapshot) => {
          const found = durable.cards.find((c) => c.client_op === payload.clientOp)?.id;
          return found ? { [payload.tempId]: found } : {};
        }
      : payload.kind === 'create-list'
        ? // The list create's ACK carries no id (mcp_create_list answers
          // ok-only), so the echo is the only place the durable id mints
          // for the engine's parked follow-ups.
          (durable: BoardSnapshot) => {
            const found = durable.lists.find((l) => l.client_op === payload.clientOp)?.id;
            return found ? { [payload.tempId]: found } : {};
          }
        : undefined;
  return {
    kind: payload.kind,
    guards: guardsFor(payload),
    tempIds: tempIdsFor(payload),
    writes: writesFor(payload),
    ...(awaits ? { awaits } : {}),
    ...(resolveAck ? { resolveAck } : {}),
    ...(resolveIds ? { resolveIds } : {}),
    describe: () => describeBoardOp(payload, view()),
    apply: (draft) => {
      const now = new Date().toISOString();
      applyBoardOp(draft, payload, now);
      applyToStore?.(payload, now);
    },
    ...(send ? { send } : {}),
    echo: (durable) => echoBoardOp(durable, payload),
    // #145 — only a write a replay can never duplicate auto-retries.
    idempotent: isIdempotentBoardOp(payload),
  };
}

/** #257 (ADR-0025) — the server compares only these fields; the guard a
 *  record's `expected` is narrowed to before it rides a send. Tags and
 *  assignees have no expected-value comparison yet (the server op
 *  takes none) — their captured values stay on the record for the
 *  day they do. */
export function expectedGuard(
  expected: unknown,
): { title?: string; description?: string; priority?: string | null } | undefined {
  if (!expected || typeof expected !== 'object') return undefined;
  const source = expected as Record<string, unknown>;
  const guard: { title?: string; description?: string; priority?: string | null } = {};
  if (typeof source.title === 'string') guard.title = source.title;
  if (typeof source.description === 'string') guard.description = source.description;
  if (source.priority === null || typeof source.priority === 'string') {
    guard.priority = source.priority as string | null;
  }
  return Object.keys(guard).length > 0 ? guard : undefined;
}

/** The rehydrate wrapper: a REPLAYED op may re-enter after its local
 *  apply already ran (the pre-reload apply survived in the loaded
 *  session, or the durable snapshot already carries the create). A
 *  create's re-apply would push a SECOND temp row — skip when the row
 *  is already there; a comment's re-apply would double-bump the card's
 *  count — skip when the count already carries it; every other kind's
 *  apply is an idempotent set. */
export function replaySpec(
  payload: BoardOpPayload,
  view: () => BoardSnapshot,
  send: () => Promise<unknown>,
  applyToStore?: (payload: BoardOpPayload, now: string) => void,
): OpSpec<BoardSnapshot> {
  const spec = cardOpSpec(payload, view, send, applyToStore);
  // #267 rule 3 — a replayed op is a queued change by definition: a
  // later refusal is the queue panel's alone, so the engine retires
  // the op quietly (no toast, no tray — the revert still runs).
  spec.requeuedSend = () => true;
  if (payload.kind === 'create-card' || payload.kind === 'create-list') {
    const rows = payload.kind === 'create-card' ? 'cards' : 'lists';
    return {
      ...spec,
      apply: (draft) => {
        if (draft[rows].some((row: { id: string }) => row.id === payload.tempId)) return;
        const now = new Date().toISOString();
        applyBoardOp(draft, payload, now);
        applyToStore?.(payload, now);
      },
    };
  }
  if (payload.kind === 'comment-created') {
    return {
      ...spec,
      apply: (draft) => {
        if (echoBoardOp(draft, payload)) return;
        const now = new Date().toISOString();
        applyBoardOp(draft, payload, now);
        // The same skip guard covers the store: a replayed comment bumps
        // the row once, exactly like the view's count.
        applyToStore?.(payload, now);
      },
    };
  }
  return spec;
}
