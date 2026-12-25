// The queue's plain sentences (#256) — in their own module since #267
// (board-outbox.ts is under the file-size guard). The public queue
// lists records from screens that never saw the op's view, so the
// summary is PERSISTED at enqueue (the view still holds the old
// values — a rename names both halves). These are standalone
// sentences ("Move #12 “Fix login” to “Done”"), a different register
// from the #121 failure copy ("Couldn't …"), which reads after its
// prefix. Computed once, stored on the record, never recomputed.
import type { BoardSnapshot } from './boards';
import { cardRef, listRef, type BoardOpPayload } from './board-ops';

/** The enqueue-time plain sentence for a board op (the record's
 *  summary). */
export function boardQueueSentence(payload: BoardOpPayload, board: BoardSnapshot): string {
  switch (payload.kind) {
    case 'create-card':
      return `Add card “${payload.title}” to ${listRef(board, payload.listId)}`;
    case 'move-card':
      return `Move card ${cardRef(board, payload.cardId)} to ${listRef(board, payload.listId)}`;
    case 'update-card': {
      const name = cardRef(board, payload.cardId);
      if (payload.title !== undefined) {
        const old = board.cards.find((c) => c.id === payload.cardId)?.title;
        return old && old !== payload.title
          ? `Rename card ${name} to “${payload.title}”`
          : `Rename card to “${payload.title}”`;
      }
      return `Update card ${name}`;
    }
    case 'delete-card':
      return `Delete card ${cardRef(board, payload.cardId)}`;
    case 'resolve-card':
      return `${payload.resolved ? 'Resolve' : 'Reopen'} card ${cardRef(board, payload.cardId)}`;
    case 'mark-card':
      return `Update card ${cardRef(board, payload.cardId)}`;
    case 'comment-created':
      return `Comment on card ${cardRef(board, payload.cardId)}`;
    case 'create-list':
      return `Add list “${payload.name}”`;
    case 'update-list':
      return payload.name === undefined
        ? `Update list ${listRef(board, payload.listId)}`
        : `Rename list ${listRef(board, payload.listId)} to “${payload.name}”`;
    case 'move-list':
      return `Move list ${listRef(board, payload.listId)}`;
    case 'delete-list':
      return `Delete list ${listRef(board, payload.listId)}`;
    case 'update-board':
      if (payload.name !== undefined) {
        return board.board.name && board.board.name !== payload.name
          ? `Rename board “${board.board.name}” to “${payload.name}”`
          : `Rename board to “${payload.name}”`;
      }
      return payload.accessDelegation !== undefined
        ? 'Update board access settings'
        : 'Update board settings';
  }
}
