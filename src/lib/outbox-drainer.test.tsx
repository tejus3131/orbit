// What the app-wide drainer sends for a record no surface owns (#256),
// and how its wakes behave (#145): a pending backoff timer never holds
// an interactive kick.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';

const ctl = vi.hoisted(() => {
  const connectivityListeners = new Set<() => void>();
  return {
    connectivityListeners,
    fireConnectivity: () => {
      for (const listener of connectivityListeners) listener();
    },
  };
});

vi.mock('./boards', () => ({
  addComment: vi.fn(async () => ({ id: 'comment-1' })),
  postBoardMessage: vi.fn(async () => ({ id: 'message-1' })),
  createBoard: vi.fn(async () => ({ id: 'board-1' })),
}));

vi.mock('./offline-state', () => ({
  connectivity: () => 'online',
  onConnectivityChange: (listener: () => void) => {
    ctl.connectivityListeners.add(listener);
    return () => ctl.connectivityListeners.delete(listener);
  },
}));

import { addComment, createBoard, postBoardMessage } from './boards';
import { CHAT_QUEUE_KIND } from './outbox-authors';
import { createOutboxDrainer, safeToResend, sendDirect } from './outbox-drainer';
import { outboxEnqueue, outboxListAll, outboxPurgeUser } from './outbox-store';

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
    expect(postBoardMessage).toHaveBeenCalledWith('b1', 'hello', 'op-1', undefined);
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

describe('the wakes (#145)', () => {
  // The drainer's backoff timer only ever re-kicks — an interactive kick
  // (a reconnect) drains at once. These tests run the real store (its
  // in-memory backend in jsdom) and the real outbox-authors; only the
  // sends and the connectivity read are doubles.
  const record = (id: string) => ({
    id,
    userId: 'u1',
    boardId: 'b1',
    kind: 'board-created',
    payload: { board: { name: 'X', client_op: `op-${id}` } },
    enqueuedAt: Date.now(),
    attempts: 0,
  });

  const mountDrainer = () => {
    const disposers: (() => void)[] = [];
    createRoot((dispose) => {
      disposers.push(dispose);
      createOutboxDrainer(() => 'u1');
    });
    return () => disposers.forEach((dispose) => dispose());
  };

  beforeEach(() => {
    vi.useFakeTimers();
    outboxPurgeUser('u1');
    return async () => {
      outboxPurgeUser('u1');
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const settle = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  it('a reconnect drains at once — a pending backoff timer never holds it', async () => {
    // Random 0 pins the first backoff slot to its floor: 500ms.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.mocked(createBoard).mockRejectedValueOnce({ status: 503 });
    await outboxEnqueue(record('w1'));
    const dispose = mountDrainer();
    await settle(); // the mount pass: the send fails retryably, parks, backoff arms
    expect((await outboxListAll('u1')).map((r) => r.id)).toEqual(['w1']);

    vi.mocked(createBoard).mockResolvedValue('board-2');
    ctl.fireConnectivity(); // the interactive kick — 1ms later, not 500ms
    await settle(1);
    expect(await outboxListAll('u1')).toEqual([]);
    expect(createBoard).toHaveBeenCalledTimes(2);
    dispose();
  });

  it('a connectivity flip with an empty queue kicks nothing', async () => {
    const dispose = mountDrainer();
    await settle();
    vi.mocked(createBoard).mockClear();
    ctl.fireConnectivity();
    await settle(1);
    expect(createBoard).not.toHaveBeenCalled();
    dispose();
  });
});
