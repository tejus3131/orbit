// The board outbox's send rebuilds (#144/#256): the `CardSends` surface
// the route injects, and `sendFor` — the record → send closure builder
// the drain, the replay and the app-wide drainer all share.
import type { BoardSnapshot, ListPatch } from '../boards';
import type { BoardOpPayload, NewCardExtra } from '../board-ops';
import type { OutboxRecord } from '../outbox-store';

/** The server calls, injected so tests drive the drain without a
 *  database (the route passes the real ones from boards.ts). #256 adds
 *  the list/board/comment sends and the `expected` channel: what the
 *  user saw when they acted (a move's previous list, an update's
 *  previous values), threaded from the record through every send —
 *  #257's server-side conflict check consumes it. */
export type CardSends = {
  createCard: (
    listId: string,
    title: string,
    clientOp: string,
    extra?: NewCardExtra,
  ) => Promise<unknown>;
  /** `expected` carries the previous list ({ list_id }) — #257 hands it
   *  to the server's conflict check; today the server call ignores it. */
  moveCard: (
    cardId: string,
    listId: string,
    position: number,
    expected?: { list_id?: string },
  ) => Promise<unknown>;
  /** `expected` carries the previous values of the changed fields —
   *  #257 hands it to the server's conflict check. */
  updateCard: (
    cardId: string,
    patch: Record<string, unknown>,
    clientOp: string | null,
    expected?: Record<string, unknown>,
  ) => Promise<unknown>;
  resolveCard: (cardId: string) => Promise<unknown>;
  unresolveCard: (cardId: string) => Promise<unknown>;
  createList: (boardId: string, name: string, clientOp: string) => Promise<unknown>;
  updateList: (listId: string, patch: ListPatch) => Promise<unknown>;
  deleteList: (listId: string) => Promise<unknown>;
  updateBoard: (
    boardId: string,
    patch: { name?: string; description?: string; accessDelegation?: boolean },
  ) => Promise<unknown>;
  addComment: (
    cardId: string,
    body: string,
    clientOp: string,
    cardClientOp: string | null,
    replyTo?: string | null,
  ) => Promise<unknown>;
};

/** Rebuild a board op's send from its stored record — the closures are
 *  never persisted, always rebuilt (the registry contract). The temp-id
 *  fallbacks mirror the live route exactly: an update on a provisional
 *  row sends the temp id plus its create's client_op, and
 *  mcp_update_card resolves the durable row by it. The view is optional
 *  (#256): the app drainer rebuilds sends without a mounted engine, and
 *  a replayed record carries the create's stamp itself. */
export function sendFor(
  record: OutboxRecord,
  sends: CardSends,
  view?: () => BoardSnapshot,
  boardId?: () => string,
): (() => Promise<unknown>) | undefined {
  const payload = record.payload as BoardOpPayload;
  if (typeof payload?.kind !== 'string') return undefined;
  switch (payload.kind) {
    case 'create-card':
      return () => sends.createCard(payload.listId, payload.title, payload.clientOp, payload.extra);
    case 'move-card': {
      const expected = record.expected as { list_id?: string } | undefined;
      // A move's fractional position is neighbour-RELATIVE by
      // construction (the planner's midpoints), so the stored position
      // IS the rebase against the current neighbours: unmoved cards
      // still sort around it, moved ones took new positions elsewhere,
      // and a rare tie heals on the next drag (ADR-0022's rebase rule).
      return () =>
        // #257 (ADR-0025): `expected` — the list the user saw the card in
        // when they dragged it — rides the send; the server's
        // compare-and-move refuses with CONFLICT when a teammate moved
        // the card elsewhere first, keeping their placement.
        sends.moveCard(payload.cardId, payload.listId, payload.position, expected);
    }
    case 'update-card':
      return () => {
        const clientOp =
          payload.clientOp ??
          view?.().cards.find((c) => c.id === payload.cardId)?.client_op ??
          null;
        const expected = record.expected as Record<string, unknown> | undefined;
        return sends.updateCard(
          payload.cardId,
          {
            ...(payload.title !== undefined ? { title: payload.title } : {}),
            ...(payload.description !== undefined ? { description: payload.description } : {}),
            ...(payload.priority !== undefined ? { priority: payload.priority } : {}),
            ...(payload.tags !== undefined ? { tagIds: payload.tags.map((tag) => tag.id) } : {}),
            ...(payload.assignees !== undefined ? { assignees: payload.assignees } : {}),
          },
          clientOp,
          // #257 (ADR-0025): `expected` — the previous values of the
          // changed fields — rides the send; the server compares and
          // refuses with CONFLICT when a teammate changed one first,
          // keeping their change.
          expected,
        );
      };
    case 'resolve-card':
      return () =>
        payload.resolved ? sends.resolveCard(payload.cardId) : sends.unresolveCard(payload.cardId);
    case 'create-list':
      return () =>
        sends.createList(boardId ? boardId() : record.boardId, payload.name, payload.clientOp);
    case 'update-list':
      return () =>
        sends.updateList(payload.listId, {
          ...(payload.name !== undefined ? { name: payload.name } : {}),
          ...(payload.description !== undefined ? { description: payload.description } : {}),
          ...(payload.resolvesCards !== undefined ? { resolvesCards: payload.resolvesCards } : {}),
        });
    case 'delete-list':
      return () => sends.deleteList(payload.listId);
    case 'update-board':
      return () =>
        sends.updateBoard(boardId ? boardId() : record.boardId, {
          ...(payload.name !== undefined ? { name: payload.name } : {}),
          ...(payload.description !== undefined ? { description: payload.description } : {}),
          ...(payload.accessDelegation !== undefined
            ? { accessDelegation: payload.accessDelegation }
            : {}),
        });
    case 'comment-created':
      // The drawer's live send carried the card's create stamp when the
      // card was provisional; the record keeps it (a superset of the
      // registry payload — the panels store their send-only extras on
      // it), so a takeover (the drain, the app drainer) resolves the
      // card server-side exactly the same way.
      return () =>
        sends.addComment(
          payload.cardId,
          payload.body,
          payload.clientOp,
          (payload as { cardClientOp?: string | null }).cardClientOp ?? null,
          payload.quote?.id ?? null,
        );
    default:
      return undefined;
  }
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
