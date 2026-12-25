// Extracted from the board route (card #137): the engine-op author
// closures — addCard, moveCard, resolve, and the list/board renames —
// plus the card-update path and the edit gate. All plain functions (no
// signal/effect/memo of their own): they enqueue through runOp, and the
// engine owns the reactive life. A helper module so the route stays a
// wiring file (L5 rule 6).
import { type RouteProps } from '@solidjs/router';

import {
  createCard,
  createList,
  deleteList,
  moveCard as moveCardServer,
  resolveCard as resolveCardServer,
  unresolveCard as unresolveCardServer,
  updateBoard as updateBoardServer,
  updateCard as updateCardServer,
  updateList as updateListServer,
} from '../../../lib/boards';
import { sendCardMark, sendListPlace } from '../../../lib/board-outbox/direct-sends';
import { planDrop } from '../../../lib/card-drop';
import type { CardMark } from '../../../lib/card-links';
import { useEntities } from '../../../lib/entity-store';
import {
  captureCardCompleted,
  captureCardCreated,
  captureCardMoved,
  captureTagApplied,
} from '../../../lib/telemetry';
import { placed, type ListPlace } from '../../../lib/list-layout';
import { useOffline } from '../../../lib/use-offline';
import { connectivity } from '../../../lib/offline-state';
import { showToast } from '../../../lib/toasts';
import type { BoardSync } from './create-board-sync';

export function createBoardOps(props: RouteProps<'/w/:workspaceId/b/:boardId'>, sync: BoardSync) {
  const { view, me, engine, runOp } = sync;
  const entities = useEntities();

  // ── engine ops: instant local apply, server ACK, echo retirement ──────
  const addCard = (listId: string, title: string) => {
    const position =
      (view()
        .cards.filter((c) => c.list_id === listId)
        .reduce((max, c) => Math.max(max, c.position), 0) || 0) + 1;
    const clientOp = crypto.randomUUID();
    const tempId = crypto.randomUUID();
    // Captured as a plain local: the telemetry closure fires at echo
    // retirement (outside any tracked scope) and the board is stable
    // for the life of the op.
    const boardId = props.params.boardId;
    runOp(
      { kind: 'create-card', tempId, listId, title, position, clientOp },
      () => createCard(listId, title, clientOp),
      // The cardCreated behavior event: quick-add creates bare cards —
      // a description can arrive later via update-card, but cards have
      // no due-date field anywhere yet (no column, no update patch), so
      // has_due_date ships false at every create until the redesign
      // adds the affordance (the forward-schema slot pattern).
      () => captureCardCreated({ boardId, hasDescription: false, hasDueDate: false }),
    );
    return { tempId, clientOp };
  };

  const myPersonId = () => entities.personIdOf(view().board.workspace_id ?? '', me()?.id ?? '');

  /** The card leaves the board: say what went, with the way back. */
  const saysFinished = (cardId: string, back: 'Undo' | 'Reopen') => {
    if (connectivity() === 'offline') return;
    const number = view().cards.find((card) => card.id === cardId)?.number;
    showToast({
      message: number ? `Finished #${number}` : 'Card finished',
      action: { label: back, run: () => toggleResolve(cardId, false) },
    });
  };

  const moveCard = (cardId: string, toListId: string, toIndex: number) => {
    // The planner never ties (lib/card-drop.ts): a healthy gap takes the
    // midpoint; a degenerate zone — tied neighbours, or a gap halved to
    // float precision — heals: the segment re-spreads across its gap
    // and the displaced cards ride along as extra move ops. Without the
    // heal, a drop inside a tie computed (1+1)/2 = 1: the card JOINED
    // the tie and the fold's re-merge shuffled it seconds later.
    const drop = planDrop(view().cards, toListId, toIndex, cardId);
    for (const heal of drop.heals) {
      // A provisional (relayed) card's write lives on its author's
      // machine — healing it locally would fight the prediction.
      if (engine.isTemp(heal.cardId)) continue;
      runOp(
        { kind: 'move-card', cardId: heal.cardId, listId: toListId, position: heal.position },
        () => moveCardServer(heal.cardId, toListId, heal.position),
        undefined,
        // #256 — what the user saw: the card's list before the heal
        // displaced it (conflict context for #257).
        { list_id: view().cards.find((c) => c.id === heal.cardId)?.list_id },
      );
    }
    // The card_moved behavior event: plain locals captured at authoring
    // time — the telemetry closure fires at echo retirement (outside any
    // tracked scope), by which point the card may already have moved on.
    // The heals are the same drag's mechanical re-spread — counting them
    // would count one move twice.
    const boardId = props.params.boardId;
    const listFrom = view().cards.find((c) => c.id === cardId)?.list_id ?? null;
    // Arriving in a list that finishes cards (ADR-0037) says so, like the
    // card's own Finish button does.
    const finishes =
      listFrom !== toListId && view().lists.some((l) => l.id === toListId && l.resolves_cards);
    if (finishes) saysFinished(cardId, 'Reopen');
    runOp(
      {
        kind: 'move-card',
        cardId,
        listId: toListId,
        position: drop.position,
        ...(finishes ? { finish: { at: new Date().toISOString(), by: myPersonId() } } : {}),
      },
      () => moveCardServer(cardId, toListId, drop.position),
      () => {
        captureCardMoved({ boardId, listFrom, listTo: toListId });
        if (finishes) captureCardCompleted({ boardId });
      },
      // #256 — what the user saw when they dragged: the list the card
      // came FROM. The queue stores it with the record and hands it to
      // the send; #257's server-side conflict check consumes it.
      { list_id: view().cards.find((c) => c.id === cardId)?.list_id },
    );
  };

  /** The time capsule's hide/unhide (0059): resolve removes the card from
   *  the board's lists; unresolve brings it back to its frozen list (the
   *  RPC heals position and logs the trail). */
  const toggleResolve = (cardId: string, resolved: boolean) => {
    // Same capture rule as addCard above — the closure fires untracked.
    const boardId = props.params.boardId;
    if (resolved) saysFinished(cardId, 'Undo');
    runOp(
      {
        kind: 'resolve-card',
        cardId,
        resolved,
        at: new Date().toISOString(),
        by: myPersonId(),
      },
      () => (resolved ? resolveCardServer(cardId) : unresolveCardServer(cardId)),
      // Completion only — an unresolve is not a task success.
      resolved ? () => captureCardCompleted({ boardId }) : undefined,
    );
  };

  const markCard = (cardId: string, change: CardMark) => {
    runOp({ kind: 'mark-card', cardId, change }, sendCardMark(cardId, change));
  };

  const addList = (name: string) => {
    const position = (view().lists.reduce((max, l) => Math.max(max, l.position), 0) || 0) + 1;
    const clientOp = crypto.randomUUID();
    runOp({ kind: 'create-list', tempId: crypto.randomUUID(), name, position, clientOp }, () =>
      createList(props.params.boardId, name, clientOp),
    );
  };

  const removeList = (listId: string) => {
    runOp({ kind: 'delete-list', listId }, () => deleteList(listId));
  };

  const renameList = (listId: string, name: string) => {
    runOp({ kind: 'update-list', listId, name }, () => updateListServer(listId, { name }));
  };

  /** Cards moved into the list from now on are finished (ADR-0037). */
  const finishCardsIn = (listId: string, resolvesCards: boolean) => {
    runOp({ kind: 'update-list', listId, resolvesCards }, () =>
      updateListServer(listId, { resolvesCards }),
    );
  };

  const moveList = (listId: string, place: ListPlace) => {
    // A list still being made has no id the server knows.
    if (engine.isTemp(listId) || (place !== 'out' && engine.isTemp(place.beside))) return;
    const columnId = crypto.randomUUID();
    if (!placed(view().lists, listId, place, columnId)) return;
    runOp({ kind: 'move-list', listId, place, columnId }, sendListPlace(listId, place, columnId));
  };

  const renameBoard = (name: string) => {
    runOp({ kind: 'update-board', name }, () => updateBoardServer(props.params.boardId, { name }));
  };
  const describeBoard = (description: string) => {
    runOp({ kind: 'update-board', description }, () =>
      updateBoardServer(props.params.boardId, { description }),
    );
  };
  /** Owners/admins: may anyone with access grant others onto this board?
   *  Drives the mention flow — ON lets mentioners grant directly, OFF
   *  routes them through an ask-the-admins request. */
  const toggleDelegation = (on: boolean) => {
    runOp({ kind: 'update-board', accessDelegation: on }, () =>
      updateBoardServer(props.params.boardId, { accessDelegation: on }),
    );
  };

  const updateCard = (
    cardId: string,
    patch: {
      title?: string;
      description?: string;
      priority?: string | null;
      tags?: { id: string; name: string }[];
      assignees?: string[];
    },
    clientOp?: string | null,
  ) => {
    // #256 — what the user saw when they edited: the previous values of
    // exactly the fields this update changes (an untouched field is not
    // conflict context). Captured BEFORE the optimistic apply, stored
    // on the queue record, handed to the send — #257's server-side
    // conflict check consumes it.
    const prev = view().cards.find((c) => c.id === cardId);
    const expected: Record<string, unknown> = {};
    if (patch.title !== undefined && prev) expected.title = prev.title;
    if (patch.description !== undefined && prev) expected.description = prev.description;
    if (patch.priority !== undefined && prev) expected.priority = prev.priority;
    if (patch.tags !== undefined && prev) expected.tags = prev.tags;
    if (patch.assignees !== undefined && prev) expected.assignees = prev.assignees;
    // The tag_applied behavior event: one per edit that applies at
    // least one tag the card didn't have (a pure removal is not an
    // application). Captured against the same pre-apply view the
    // conflict context reads.
    const appliedTag =
      (patch.tags?.filter((tag) => !prev?.tags?.some((existing) => existing.id === tag.id))
        .length ?? 0) > 0;
    runOp(
      {
        kind: 'update-card',
        cardId,
        // The create's stamp when the target is still provisional: the
        // send and the echo resolve the durable row by it (#144), and
        // the edit parks BEHIND its create instead of superseding it,
        // so an offline create+edit queue drains in order.
        ...(clientOp ? { clientOp } : {}),
        ...(engine.isTemp(cardId) ? { awaitsCard: cardId } : {}),
        title: patch.title,
        description: patch.description,
        priority: patch.priority,
        tags: patch.tags,
        assignees: patch.assignees,
      },
      () =>
        updateCardServer(
          cardId,
          {
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
            ...(patch.tags !== undefined ? { tagIds: patch.tags.map((tag) => tag.id) } : {}),
            ...(patch.assignees !== undefined ? { assignees: patch.assignees } : {}),
          },
          clientOp ?? null,
        ),
      // 'card' — the drawer's tag input, the only application surface
      // today; the kind is the surface, not the tag.
      appliedTag
        ? () => captureTagApplied({ kind: 'card', boardId: props.params.boardId })
        : undefined,
      Object.keys(expected).length > 0 ? expected : undefined,
    );
  };

  // Viewers see the board without the editing surface: no mutation UI, no
  // drag; their effective access comes with every snapshot. Offline is
  // the same surface for everyone: read-only. So is a retired board
  // (#268) — the database refuses every write; the UI just stops
  // offering them.
  const offline = useOffline();
  const canEdit = () =>
    view().myAccess === 'edit' && !offline() && view().board.retired_at === null;

  return {
    addCard,
    moveCard,
    toggleResolve,
    markCard,
    addList,
    removeList,
    renameList,
    finishCardsIn,
    moveList,
    renameBoard,
    describeBoard,
    toggleDelegation,
    updateCard,
    canEdit,
  };
}

export type BoardOps = ReturnType<typeof createBoardOps>;
