// The server render's one-value seeds (card #296): the v1 live() producers
// are gone, so a render reads the snapshot once and the stream ends.
import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  board: { id: 'b1', cards: [], lists: [] },
  boards: { boards: [], access: {} },
}));

vi.mock('./read', () => ({
  getBoardSnapshot: vi.fn(async () => h.board),
  getBoardsSnapshot: vi.fn(async () => h.boards),
}));
vi.mock('./chat', () => ({ getBoardChatSnapshot: vi.fn(async () => [{ id: 'm1' }]) }));

import { boardSeed, boardsSeed } from './seed';

describe('server-render seeds', () => {
  it('boardSeed yields one composite (snapshot + chat, empty digests) then ends', async () => {
    const values: unknown[] = [];
    for await (const value of boardSeed('b1')) values.push(value);
    expect(values).toEqual([{ ...h.board, chat: [{ id: 'm1' }], commentPages: {}, newEvents: [] }]);
    expect(boardSeed.status()).toBe('connected');
  });

  it('boardsSeed yields the boards snapshot once then ends', async () => {
    const values: unknown[] = [];
    for await (const value of boardsSeed()) values.push(value);
    expect(values).toEqual([h.boards]);
  });
});
