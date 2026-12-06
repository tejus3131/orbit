// Card #321's investigation pin: the engine's terminal-refusal revert
// (a session-refused rename → classifyFailure non-retryable → guards
// dropped → requestReplay) completes when the durable source arrives
// through a PROMISE and parks after its first value — the board seam's
// real shape since #350 (an async streamSource resolved through
// cachedStream, whose v2 source parks on a refused snapshot fetch).
//
// Where the journey actually broke (net-matrix:450, instrumented trace
// of the full app): the replay DID emit and the merge pass DID run —
// but the failed op's guard was still in the merge's keep set, so the
// refused optimistic title survived the durable snapshot. The stall is
// downstream of the engine's stream (the outbox controller / presence
// wiring), not in the promise-returning streamSource this file pins.
// These tests were green before AND after the suspect range
// 27171bc..efa3ae5 — they guard the replay contract while the real fix
// lands at its true layer.
import { describe, expect, it } from 'vitest';
import { createRoot, flush } from 'solid-js';

import { createBoardEngine } from './sync';
import { cachedStream } from './cache';
import type { BoardSnapshot, CardView, ListRow } from './boards';

const lists = (): ListRow[] => [
  {
    id: 'l1',
    board_id: 'b1',
    name: 'To do',
    position: 1,
    created_at: '',
    client_op: null,
    description: '',
    deleted_at: null,
    deleted_by: null,
  },
];

const card = (id: string, listId: string, position: number, title = id): CardView => ({
  id,
  board_id: 'b1',
  list_id: listId,
  title,
  description: '',
  position,
  created_by: 'u1',
  created_at: '',
  updated_at: '',
  client_op: null,
  number: null,
  resolved_at: null,
  resolved_by: null,
  comment_count: 0,
  last_comment_at: null,
  priority: null,
  tags: [],
  assignees: [],
});

const snapshot = (cards: CardView[]): BoardSnapshot => ({
  board: {
    id: 'b1',
    name: 'Board',
    owner_id: 'u1',
    workspace_id: null,
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: lists(),
  cards,
  revision: 1,
  myAccess: null,
  denied: false,
});

const EMPTY: BoardSnapshot = {
  board: {
    id: '',
    name: '',
    owner_id: '',
    workspace_id: null,
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: [],
  cards: [],
  revision: 0,
  myAccess: null,
  denied: false,
};

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

const REFUSAL = { name: 'AuthRequiredError', message: 'Sign in first', status: 500 };

describe('#321: the terminal-refusal revert through the promise-returning seam', () => {
  it('a session-refused rename reverts when the source resolves through a promise and parks', async () => {
    const initial = snapshot([card('c1', 'l1', 1)]);
    // The v2 source's shape after a refused session: one snapshot, then
    // the quiet park (snapSafe retrying, the topic never waking).
    async function* parkedSource(): AsyncGenerator<BoardSnapshot> {
      yield initial;
      await new Promise(() => {});
    }
    const streamSource = async (boardId: string) =>
      cachedStream(`board:${boardId}`, () => parkedSource(), 'board-revalidate', 'board-open');
    let engine!: ReturnType<typeof createBoardEngine>;
    const dispose = createRoot((d) => {
      engine = createBoardEngine(streamSource, () => 'b1', EMPTY);
      return d;
    });
    try {
      await settle();
      expect(engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('c1');
      engine.mutate({
        kind: 'updateCard',
        guards: ['c1'],
        apply: (draft) => {
          const target = draft.cards.find((c) => c.id === 'c1');
          if (target) target.title = 'Renamed';
        },
        send: () => Promise.reject(REFUSAL),
        echo: () => false,
        idempotent: true,
      });
      await settle();
      // Terminal: the tray owns it, never a retry schedule.
      expect(engine.failed().map((op) => op.error)).toEqual(['Sign in first']);
      // And the view is back at the durable name.
      expect(engine.view().cards.find((c) => c.id === 'c1')?.title).toBe('c1');
    } finally {
      dispose();
    }
  });
});
