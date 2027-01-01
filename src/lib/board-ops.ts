// The board op registry: the canonical vocabulary every mutation is
// expressed in. The AUTHOR runs an op through the outbox (instant local
// apply, server write, echo retirement) AND relays it over the realtime
// channel so peers see it immediately. RECEIVERS apply the same op as a
// PROVISIONAL prediction: same apply, same guard, same echo retirement —
// the only difference is that the send lives on someone else's machine.
//
// This is the Figma-multiplayer pattern (relay-before-apply + provisional
// state superseded by the authoritative echo), which the sync engine
// already implements for local ops: guards keep intermediate durable
// snapshots from clobbering a change still in flight, the echo retires
// the op when the durable state contains its effect, and a dropped/failed
// op reverts to the durable state. The database stays the single source of
// truth; the broadcast only ever hides latency.
import { BOARD_ENTITY, cardGuard, listGuard } from './sync';
import type { BoardSnapshot, CardView, ListRow } from './boards';
import { FINISHED, linkKey, marked, openQuestions, type CardMark } from './card-links';
import { placed, type ListPlace } from './list-layout';
import type { Quote } from './quote';

export type CreateCardOp = {
  kind: 'create-card';
  tempId: string;
  listId: string;
  title: string;
  position: number;
  /** Identity stamp persisted on the durable row — exact echo matching. */
  clientOp: string;
  /** What the "New card" form filled in besides the title. */
  extra?: NewCardExtra;
};
export type NewCardExtra = {
  description?: string;
  priority?: string;
  tags?: { id: string; name: string }[];
  assignees?: string[];
  links?: string[];
};
export type MoveCardOp = {
  kind: 'move-card';
  cardId: string;
  listId: string;
  position: number;
  /** The card arrives in a list that finishes cards (ADR-0037): the server
   *  resolves it in the same write. */
  finish?: { at: string; by: string | null };
};
export type UpdateCardOp = {
  kind: 'update-card';
  cardId: string;
  title?: string;
  description?: string;
  priority?: string | null;
  /** Linked tags as {id, name} — the id is the truth, the name displays. */
  tags?: { id: string; name: string }[];
  assignees?: string[];
  /** The create's identity stamp, present when the target is still a
   *  PROVISIONAL row (the drawer edits mid-create): the send resolves
   *  the durable card by it server-side, the persisted queue replays it
   *  after a reload, and the echo matches the durable row by it — the
   *  temp id never matches one (#144). */
  clientOp?: string;
  /** #144 — the provisional row's TEMP id this edit waits on (present
   *  with clientOp when the target is still provisional): the op parks
   *  behind its create instead of SUPERSEDING it, so an offline
   *  create+edit queue drains in order and both writes land. The
   *  create's ACK/echo mints the durable id; the send resolves the row
   *  by clientOp server-side, so the swap is bookkeeping here. */
  awaitsCard?: string;
};
/** KEPT DELIBERATELY (0059 made cards undeletable — resolve instead): old
 *  clients may still relay in-flight 'delete-card' ops, and the engine
 *  replays history; new writes use 'resolve-card'. Do not "clean up". */
export type DeleteCardOp = { kind: 'delete-card'; cardId: string };
/** Resolve / unresolve — the time capsule's hide/unhide (0059). The card
 *  stays (fully editable, still logged); the board's lists just stop
 *  showing it. `at`/`by` stamp the optimistic view until the echo. */
export type ResolveCardOp = {
  kind: 'resolve-card';
  cardId: string;
  resolved: boolean;
  at: string;
  by: string | null;
};
/** A link added or removed, an agent's claim released, or "needs you" cleared. */
export type MarkCardOp = { kind: 'mark-card'; cardId: string; change: CardMark };
/** A comment landing on a card — the board engine bumps the card's stats;
 *  the open drawer's own engine appends the row itself. countBefore is the
 *  author's count at send time (a lower bound for the echo). */
export type CommentCreatedOp = {
  kind: 'comment-created';
  tempId: string;
  cardId: string;
  body: string;
  author: string;
  /** The author's id + avatar — the chat-style rows render instantly at
   *  receivers, exactly like the author's optimistic row. */
  authorId: string | null;
  avatarUrl: string | null;
  createdAt: string;
  clientOp: string;
  countBefore: number;
  /** #256 — the target card's create stamp when the card is still
   *  provisional. The drawer's LIVE send carries it as an argument; the
   *  queue record stores it here so a takeover (another tab's drain, the
   *  app-wide drainer) resolves the card server-side the same way. */
  cardClientOp?: string | null;
  /** The comment it answers (ADR-0051). */
  quote?: Quote | null;
};
export type CreateListOp = {
  kind: 'create-list';
  tempId: string;
  name: string;
  position: number;
  clientOp: string;
};
export type UpdateListOp = {
  kind: 'update-list';
  listId: string;
  name?: string;
  description?: string;
  /** Finish the cards moved into this list (ADR-0037). */
  resolvesCards?: boolean;
};
export type MoveListOp = {
  kind: 'move-list';
  listId: string;
  place: ListPlace;
  /** The id of the column it gets when it does not join another. */
  columnId: string;
};
export type DeleteListOp = { kind: 'delete-list'; listId: string };
export type UpdateBoardOp = {
  kind: 'update-board';
  name?: string;
  description?: string;
  /** Owners/admins only — may editors grant board access themselves? */
  accessDelegation?: boolean;
};

export type BoardOpPayload =
  | CreateCardOp
  | MoveCardOp
  | UpdateCardOp
  | ResolveCardOp
  | MarkCardOp
  | DeleteCardOp
  | CommentCreatedOp
  | CreateListOp
  | UpdateListOp
  | MoveListOp
  | DeleteListOp
  | UpdateBoardOp;

/** What travels over the realtime broadcast (ephemeral — never trusted). */
export type BoardOp = { opId: string; payload: BoardOpPayload };
/** The author's relay when its server write failed: drop the prediction. */
export type BoardOpFail = { opId: string };

/** The op vocabulary — receivers ignore anything else (older/newer peers). */
export const OPS_KNOWN: ReadonlySet<string> = new Set<BoardOpPayload['kind']>([
  'create-card',
  'move-card',
  'update-card',
  'resolve-card',
  'mark-card',
  'delete-card',
  'comment-created',
  'create-list',
  'update-list',
  'move-list',
  'delete-list',
  'update-board',
]);

// ── idempotency (#145): which writes a replay can never duplicate ─────────
// The engine only auto-retries a retryable failure (a network blip, a
// 5xx, a rate limit) when the write is SAFE TO REPEAT — an ambiguous
// failure may have landed the write and lost only the answer, so a
// replay must not be able to create a second durable row. The safe set:
//   * the creates (card, list, comment) — the server dedupes through
//     the client_op partial unique indexes (ADR-0023 point 6, ADR-0025):
//     a re-sent create answers with the existing row.
//   * delete-list — a replay of a delete that landed answers "already
//     gone" (ADR-0025).
//   * the field sets (update/move/resolve card, update/move list,
//     update-board) — a replay writes the same values again.
// Deliberately NOT here: delete-card (the kept kind: no new writes), and
// mark-card (a repeated release could end the next agent's claim).

/** #145 — true when re-sending this op can never duplicate the write. */
const IDEMPOTENT_KINDS: ReadonlySet<string> = new Set([
  'create-card',
  'create-list',
  'comment-created',
  'delete-list',
  'move-card',
  'update-card',
  'resolve-card',
  'update-list',
  'move-list',
  'update-board',
]);

/** Whether the engine may auto-retry this op after an ambiguous
 *  failure (retry-policy.ts + the engine's idempotent gate). */
export function isIdempotentBoardOp(payload: BoardOpPayload): boolean {
  return IDEMPOTENT_KINDS.has(payload.kind);
}

// ── describe: the op's human summary (#121) ────────────────────────────────
// A failed optimistic write must say exactly what didn't happen. The
// summary is computed at ENQUEUE time — the view still holds the OLD
// values, so a rename can name both halves ("rename card #12 “Fix
// login” → “Fix sign-in”") — and rides on the PendingOp to the toast
// and the failures tray. Two rules: name the entity (number + title,
// not a bare id the user never saw) and read naturally after
// "Couldn't …".

/** `#12 “Fix login”` — the reference failure copy names. Falls back to
 *  `that card` when the view doesn't know it (a temp id, a concurrent
 *  delete by a peer). */
export function cardRef(board: BoardSnapshot, cardId: string): string {
  const found = board.cards.find((c) => c.id === cardId);
  if (!found) return 'that card';
  return `${typeof found.number === 'number' ? `#${found.number} ` : ''}“${found.title}”`;
}

/** `“To do”` — same contract for lists. */
export function listRef(board: BoardSnapshot, listId: string): string {
  const found = board.lists.find((l) => l.id === listId);
  return found ? `“${found.name}”` : 'that list';
}

/** Per-kind summary builders, one per op kind. The record's type makes
 *  a new kind without a describer a type error; op-describe.test walks
 *  OPS_KNOWN against it so the same gap fails a test, not just tsc. */
type BoardOpDescribers = {
  [K in BoardOpPayload['kind']]: (
    payload: Extract<BoardOpPayload, { kind: K }>,
    board: BoardSnapshot,
  ) => string;
};

export const DESCRIBE_BOARD_OP: BoardOpDescribers = {
  'create-card': (p, board) => `add card “${p.title}” to ${listRef(board, p.listId)}`,
  'move-card': (p, board) => `move card ${cardRef(board, p.cardId)}`,
  'update-card': (p, board) => {
    if (p.title === undefined) return `save card ${cardRef(board, p.cardId)}`;
    const old = board.cards.find((c) => c.id === p.cardId)?.title;
    // The rename names both halves when the old title is still in view.
    return old && old !== p.title
      ? `rename card ${cardRef(board, p.cardId)} → “${p.title}”`
      : `rename card to “${p.title}”`;
  },
  // The kept kind (0059): only in-flight relays from old clients ever
  // fail with it, but it still gets a name.
  'delete-card': (p, board) => `delete card ${cardRef(board, p.cardId)}`,
  'resolve-card': (p, board) =>
    `${p.resolved ? 'resolve' : 'reopen'} card ${cardRef(board, p.cardId)}`,
  'mark-card': (p, board) =>
    `${'answer' in p.change ? 'answer the question on' : 'seen' in p.change ? 'clear “needs you” on' : 'reply' in p.change ? 'reply on' : 'release' in p.change ? 'release' : 'link' in p.change ? 'add a link to' : 'remove a link from'} card ${cardRef(board, p.cardId)}`,
  'comment-created': (p, board) => `comment on card ${cardRef(board, p.cardId)}`,
  'create-list': (p) => `add list “${p.name}”`,
  'update-list': (p, board) =>
    p.name === undefined
      ? `save list ${listRef(board, p.listId)}`
      : `rename list ${listRef(board, p.listId)} → “${p.name}”`,
  'move-list': (p, board) => `move list ${listRef(board, p.listId)}`,
  'delete-list': (p, board) => `delete list ${listRef(board, p.listId)}`,
  'update-board': (p, board) => {
    if (p.name !== undefined) {
      return board.board.name && board.board.name !== p.name
        ? `rename board “${board.board.name}” → “${p.name}”`
        : `rename board to “${p.name}”`;
    }
    return p.accessDelegation !== undefined ? 'save board access settings' : 'save board settings';
  },
};

/** The enqueue-time human summary for a board op (#121). */
export function describeBoardOp(payload: BoardOpPayload, board: BoardSnapshot): string {
  return DESCRIBE_BOARD_OP[payload.kind](payload as never, board);
}

/** Entities the op must guard against intermediate durable snapshots.
 *  A guard names the STORE ROW the in-flight write owns (#134, L3 rule
 *  6): card and list rows guard under their entity key (`card:<id>` /
 *  `list:<id>`), so a stale snapshot's re-ingest cannot revert the op's
 *  store write (#243). Creates guard their raw temp id — the store never
 *  carries a provisional row, and the dispatch's identity swap re-keys
 *  the guard once the durable id lands — and the board's own row keeps
 *  its snapshot-shaped sentinel (BOARD_ENTITY). */
export function guardsFor(payload: BoardOpPayload): string[] {
  switch (payload.kind) {
    case 'create-card':
      return [payload.tempId];
    case 'create-list':
      return [payload.tempId];
    case 'move-card':
    case 'update-card':
    case 'resolve-card':
    case 'mark-card':
    case 'delete-card':
    case 'comment-created':
      return [cardGuard(payload.cardId)];
    case 'update-list':
    case 'move-list':
    case 'delete-list':
      return [listGuard(payload.listId)];
    case 'update-board':
      return [BOARD_ENTITY];
  }
}

/** Locally-created entities awaiting their real id from the echo. */
export function tempIdsFor(payload: BoardOpPayload): string[] {
  if (payload.kind === 'create-card' || payload.kind === 'create-list') return [payload.tempId];
  // The comment's temp row belongs to the drawer's engine; on the board
  // engine the same id guards the card so the count bump holds until
  // the echo — marking it a temp keeps the card shimmer-free (isSaving
  // is local-only) while retiring exactly the same way.
  if (payload.kind === 'comment-created') return [];
  return [];
}

/**
 * The view invariant the durable merge maintains: lists by position, cards
 * by (list order, position). Local and provisional applies must keep it
 * too — a move that only mutates `position` leaves the card at its old
 * ARRAY slot (top of the new list) until the next durable merge sorts, a
 * visible "jump after a beat" on every author and receiver.
 */
export function sortBoardDraft(draft: BoardSnapshot): void {
  draft.lists = [...draft.lists].sort((a, b) => a.position - b.position);
  const listOrder = new Map(draft.lists.map((list, index) => [list.id, index]));
  draft.cards = [...draft.cards].sort(
    (a, b) =>
      (listOrder.get(a.list_id) ?? 0) - (listOrder.get(b.list_id) ?? 0) || a.position - b.position,
  );
}

/** Apply the op's intent to a view draft (author's local apply and the
 *  receivers' provisional prediction run the SAME code), then restore the
 *  sort invariant so the move lands exactly where it will be durable. */
export function applyBoardOp(draft: BoardSnapshot, payload: BoardOpPayload, now: string): void {
  switch (payload.kind) {
    case 'create-card': {
      const row: CardView = {
        id: payload.tempId,
        board_id: draft.board.id,
        list_id: payload.listId,
        title: payload.title,
        description: payload.extra?.description ?? '',
        position: payload.position,
        created_by: null,
        created_at: now,
        updated_at: now,
        client_op: payload.clientOp,
        number: null,
        resolved_at: null,
        resolved_by: null,
        comment_count: 0,
        last_comment_at: null,
        priority: payload.extra?.priority ?? null,
        links: (payload.extra?.links ?? []).map((url) => ({ url, key: linkKey(url) ?? url })),
        claim: null,
        status_line: '',
        needs_you: false,
        questions: [],
        tags: payload.extra?.tags ?? [],
        assignees: payload.extra?.assignees ?? [],
      };
      draft.cards.push(row);
      break;
    }
    case 'comment-created': {
      const card = draft.cards.find((c) => c.id === payload.cardId);
      if (!card) break;
      card.comment_count = (card.comment_count ?? 0) + 1;
      card.last_comment_at = payload.createdAt;
      break;
    }
    case 'move-card': {
      const card = draft.cards.find((c) => c.id === payload.cardId);
      if (!card) break;
      if (card.list_id !== payload.listId) card.needs_you = false;
      card.list_id = payload.listId;
      card.position = payload.position;
      card.updated_at = now;
      if (payload.finish) {
        card.resolved_at = payload.finish.at;
        card.resolved_by = payload.finish.by;
        Object.assign(card, FINISHED);
      }
      break;
    }
    case 'update-card': {
      const card = draft.cards.find((c) => c.id === payload.cardId);
      if (!card) break;
      if (payload.title !== undefined) card.title = payload.title;
      if (payload.description !== undefined) card.description = payload.description;
      if (payload.priority !== undefined) card.priority = payload.priority;
      if (payload.tags !== undefined) card.tags = payload.tags;
      if (payload.assignees !== undefined) card.assignees = payload.assignees;
      card.tags = [...(card.tags ?? [])].sort((a, b) => a.name.localeCompare(b.name));
      card.updated_at = now;
      break;
    }
    case 'resolve-card': {
      const card = draft.cards.find((c) => c.id === payload.cardId);
      if (card) {
        card.resolved_at = payload.resolved ? payload.at : null;
        card.resolved_by = payload.resolved ? payload.by : null;
        if (payload.resolved) Object.assign(card, FINISHED);
      }
      break;
    }
    case 'mark-card': {
      const card = draft.cards.find((c) => c.id === payload.cardId);
      if (card) Object.assign(card, marked(card, payload.change));
      break;
    }
    case 'delete-card':
      draft.cards = draft.cards.filter((c) => c.id !== payload.cardId);
      break;
    case 'create-list': {
      const row: ListRow = {
        id: payload.tempId,
        board_id: draft.board.id,
        name: payload.name,
        position: payload.position,
        column_id: payload.tempId,
        resolves_cards: false,
        created_at: now,
        client_op: payload.clientOp,
        description: '',
        deleted_at: null,
        deleted_by: null,
      };
      draft.lists.push(row);
      break;
    }
    case 'update-list': {
      const list = draft.lists.find((l) => l.id === payload.listId);
      if (!list) break;
      if (payload.name !== undefined) list.name = payload.name;
      if (payload.description !== undefined) list.description = payload.description;
      if (payload.resolvesCards !== undefined) list.resolves_cards = payload.resolvesCards;
      break;
    }
    case 'move-list': {
      const list = draft.lists.find((l) => l.id === payload.listId);
      const to = placed(draft.lists, payload.listId, payload.place, payload.columnId);
      if (list && to) Object.assign(list, to);
      break;
    }
    case 'delete-list':
      // #268: the delete is a mark — the list leaves the board but its
      // resolved cards stay (they were the reason the delete was
      // allowed). They render wherever resolved cards are shown (the
      // side panel's resolved section), with the list name falling back
      // to "a deleted list" where a name was asked for.
      draft.lists = draft.lists.filter((l) => l.id !== payload.listId);
      break;
    case 'update-board':
      draft.board = {
        ...draft.board,
        ...(payload.name !== undefined ? { name: payload.name } : {}),
        ...(payload.description !== undefined ? { description: payload.description } : {}),
        ...(payload.accessDelegation !== undefined
          ? { access_delegation: payload.accessDelegation }
          : {}),
      };
      break;
  }
  sortBoardDraft(draft);
}

/** True when the durable snapshot contains this op's effect — the echo
 *  that retires the op everywhere (author and receivers alike). */
export function echoBoardOp(durable: BoardSnapshot, payload: BoardOpPayload): boolean {
  switch (payload.kind) {
    case 'create-card':
      // Exact: the durable row the author stamped (duplicate titles can't
      // confuse retirement).
      return durable.cards.some((c) => c.client_op === payload.clientOp);
    case 'create-list':
      return durable.lists.some((l) => l.client_op === payload.clientOp);
    case 'move-card': {
      const card = durable.cards.find((c) => c.id === payload.cardId);
      if (!card || card.list_id !== payload.listId) return false;
      return card.position === payload.position && (!payload.finish || !!card.resolved_at);
    }
    case 'update-card': {
      // A temp id never matches a durable row: when the edit targeted a
      // provisional create (clientOp present), the durable row answers
      // by its create's identity stamp instead (#144 — the persisted
      // replay of an edit-behind-a-create retires like any other echo).
      const card = durable.cards.find(
        (c) =>
          c.id === payload.cardId ||
          (payload.clientOp !== undefined && c.client_op === payload.clientOp),
      );
      if (!card) return false;
      if (payload.title !== undefined && card.title !== payload.title) return false;
      if (payload.description !== undefined && card.description !== payload.description)
        return false;
      if (payload.priority !== undefined && card.priority !== payload.priority) return false;
      if (payload.tags !== undefined && JSON.stringify(card.tags) !== JSON.stringify(payload.tags))
        return false;
      if (payload.assignees !== undefined) {
        const ids = (list: string[]) => [...list].sort().join(',');
        if (ids(card.assignees) !== ids(payload.assignees)) return false;
      }
      if (payload.tags !== undefined) {
        const tagIds = (list: { id: string }[]) =>
          [...list]
            .map((t) => t.id)
            .sort()
            .join(',');
        if (tagIds(card.tags) !== tagIds(payload.tags)) return false;
      }
      return true;
    }
    case 'resolve-card':
      return durable.cards.some(
        (c) => c.id === payload.cardId && Boolean(c.resolved_at) === payload.resolved,
      );
    case 'mark-card': {
      const card = durable.cards.find((c) => c.id === payload.cardId);
      if (!card) return false;
      const { change } = payload;
      if ('release' in change) return !card.claim;
      if ('seen' in change || 'reply' in change) return !card.needs_you;
      if ('answer' in change)
        return !openQuestions(card.questions).some((q) => q.id === change.answer.questionId);
      const key = linkKey('link' in change ? change.link.url : change.unlink);
      return (card.links ?? []).some((link) => link.key === key) === 'link' in change;
    }
    case 'delete-card':
      return !durable.cards.some((c) => c.id === payload.cardId);
    case 'comment-created': {
      // A card made offline is named by its temp id here; once it lands
      // only its create stamp still finds it.
      const card = durable.cards.find(
        (c) =>
          c.id === payload.cardId ||
          Boolean(payload.cardClientOp && c.client_op === payload.cardClientOp),
      );
      // The author's count is a lower bound: any durable count at or past
      // it means the comment landed (concurrent ones only raise it).
      return !!card && card.comment_count >= payload.countBefore + 1;
    }
    case 'update-list': {
      const list = durable.lists.find((l) => l.id === payload.listId);
      if (!list) return false;
      if (payload.name !== undefined && list.name !== payload.name) return false;
      if (payload.description !== undefined && list.description !== payload.description)
        return false;
      return payload.resolvesCards === undefined || list.resolves_cards === payload.resolvesCards;
    }
    case 'move-list':
      // Nothing left to move: it stands where it was put.
      return !placed(durable.lists, payload.listId, payload.place, payload.columnId);
    case 'delete-list':
      return !durable.lists.some((l) => l.id === payload.listId);
    case 'update-board': {
      if (payload.name !== undefined && durable.board.name !== payload.name) return false;
      if (payload.description !== undefined && durable.board.description !== payload.description)
        return false;
      if (
        payload.accessDelegation !== undefined &&
        durable.board.access_delegation !== payload.accessDelegation
      )
        return false;
      return true;
    }
  }
}
