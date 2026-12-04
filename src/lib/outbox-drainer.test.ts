// What the app-wide drainer sends for a record no surface owns (#256).
import { describe, expect, it, vi } from 'vitest';

vi.mock('./boards', () => ({
  addComment: vi.fn(async () => ({ id: 'comment-1' })),
  postBoardMessage: vi.fn(async () => ({ id: 'message-1' })),
}));

import { addComment, postBoardMessage } from './boards';
import { CHAT_QUEUE_KIND } from './outbox-authors';
import { safeToResend, sendDirect } from './outbox-drainer';

describe('sendDirect', () => {
  it('posts a queued chat message to the board chat, not as a card comment', async () => {
    await sendDirect({
      id: 'r1',
      userId: 'u1',
      boardId: 'b1',
      kind: CHAT_QUEUE_KIND,
      // The chat engine's own kind name — the trap the record kind settles.
      payload: { kind: 'comment-created', cardId: 'b1', body: 'hello', clientOp: 'op-1' },
      enqueuedAt: Date.now(),
      attempts: 0,
    });
    expect(postBoardMessage).toHaveBeenCalledWith('b1', 'hello', 'op-1');
    expect(addComment).not.toHaveBeenCalled();
  });
});

describe('safeToResend', () => {
  // A 5xx carries no code, and the write may already be there.
  it('re-sends a create or a list delete after a lost answer: the server replays it once', () => {
    for (const kind of [
      'create-card',
      'create-list',
      'comment-created',
      CHAT_QUEUE_KIND,
      'board-created',
      'delete-list',
    ]) {
      expect(safeToResend(undefined, kind), kind).toBe(true);
    }
  });

  it('leaves a board delete to the user, unless the server said it wrote nothing', () => {
    expect(safeToResend(undefined, 'board-deleted')).toBe(false);
    expect(safeToResend('RATE_LIMITED', 'board-deleted')).toBe(true);
  });
});
