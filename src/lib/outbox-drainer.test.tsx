// What the app-wide drainer sends for a record no surface owns (#256),
// and how its wakes behave (#145): a pending backoff timer never holds
// an interactive kick, and the SW's Background Sync message kicks the
// drain like any other wake.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';

const ctl = vi.hoisted(() => {
  const connectivityListeners = new Set<() => void>();
  const swListeners = new Map<string, (event: { data?: unknown }) => void>();
  return {
    connectivityListeners,
    swListeners,
    fireConnectivity: () => {
      for (const listener of connectivityListeners) listener();
    },
    deliverSwMessage: (data: unknown) => {
      const listener = swListeners.get('message');
      if (listener) listener({ data });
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

vi.mock('./background-sync', () => ({ registerOutboxSync: vi.fn(async () => {}) }));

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

describe('the wakes (#145)', () => {
  // The drainer's backoff timer only ever re-kicks — an interactive kick
  // (a reconnect, the SW's Background Sync message) drains at once.
  // These tests run the real store (its in-memory backend in jsdom) and
  // the real outbox-authors; only the sends and the connectivity read
  // are doubles.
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
    ctl.swListeners.clear();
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

  it("the SW's Background Sync message kicks the drain like any wake", async () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        addEventListener: (type: string, listener: (event: { data?: unknown }) => void) => {
          ctl.swListeners.set(type, listener);
        },
        removeEventListener: (type: string) => ctl.swListeners.delete(type),
      },
      configurable: true,
    });
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.mocked(createBoard).mockRejectedValueOnce({ status: 503 });
    await outboxEnqueue(record('w2'));
    const dispose = mountDrainer();
    await settle();
    expect((await outboxListAll('u1')).map((r) => r.id)).toEqual(['w2']);

    vi.mocked(createBoard).mockResolvedValue('board-3');
    ctl.deliverSwMessage({ type: 'orbit-drain-outbox' }); // the tag fired in the SW
    await settle(1);
    expect(await outboxListAll('u1')).toEqual([]);
    dispose();
  });

  it('a message that is not the outbox tag kicks nothing', async () => {
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        addEventListener: (type: string, listener: (event: { data?: unknown }) => void) => {
          ctl.swListeners.set(type, listener);
        },
        removeEventListener: (type: string) => ctl.swListeners.delete(type),
      },
      configurable: true,
    });
    vi.mocked(createBoard).mockRejectedValueOnce({ status: 503 });
    await outboxEnqueue(record('w3'));
    const dispose = mountDrainer();
    await settle();
    vi.mocked(createBoard).mockClear();
    ctl.deliverSwMessage({ type: 'orbit-navigate' });
    await settle(1);
    expect(createBoard).not.toHaveBeenCalled();
    dispose();
  });
});
