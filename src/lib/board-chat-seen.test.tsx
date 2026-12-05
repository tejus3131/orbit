// The read state's write gate (#134): only a stamp that ADVANCES past
// what this device already knows — local or already queued — schedules
// a server write. The chat panel stamps every list it DELIVERS (the
// cached seed, the topic's live yields, a refresh), and the composite's
// chat slice re-delivers the same list on every realtime event an
// observing page hears — without the gate each re-delivery would fire a
// mark_chat_seen write, and the canonical card-rename journey (a
// one-row change carries zero incidental calls on an observing page)
// would fail on the observer's own read-state flush.
//
// 'use server' functions are action stubs in the client project: the
// gate, the debounce and the localStorage stamp run for real, and the
// dispatch crosses the boundary as the stub's POST. The assertions
// ride that boundary — what the device sends — with the server client
// left as a tripwire that must never be built here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stampBoardChatSeen } from './board-chat-seen';

const fetchCalls = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => new Response('{}')));
vi.stubGlobal('fetch', fetchCalls);
vi.mock('../server/supabase', () => ({
  createSupabaseRequestClient: () => {
    throw new Error('the client project must not build a real server client');
  },
}));
vi.mock('./require-user', () => ({
  requireUser: async () => ({ id: 'u1' }),
}));

const markCalls = () =>
  fetchCalls.mock.calls.filter((call) => String(call[0]).includes('pushBoardChatSeen'));
/** The stub POSTs the action's JSON args: [boardId, seenAt]. */
const sentArgs = (call: unknown[]) =>
  JSON.parse(String((call[1] as RequestInit).body)) as [string, number];

describe('board chat read state (#134)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    fetchCalls.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('an advancing stamp schedules one debounced server write', async () => {
    stampBoardChatSeen('b-advance', 1_000);
    expect(markCalls(), 'the write is debounced, never instant').toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(markCalls()).toHaveLength(1);
    expect(sentArgs(markCalls()[0]!)).toEqual(['b-advance', 1_000]);
  });

  it('a re-delivery that does not advance pushes nothing (the resync rule)', async () => {
    stampBoardChatSeen('b-resync', 1_000);
    await vi.advanceTimersByTimeAsync(1_500);
    // The panel re-delivers the same list on every realtime event, and
    // an older row can never move the stamp back either.
    stampBoardChatSeen('b-resync', 1_000);
    stampBoardChatSeen('b-resync', 999);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(markCalls(), 'one write for one advance, none for re-deliveries').toHaveLength(1);
  });

  it('advances inside the debounce window coalesce into one write', async () => {
    stampBoardChatSeen('b-batch', 1_000);
    stampBoardChatSeen('b-batch', 2_000); // a newer row lands before the flush
    await vi.advanceTimersByTimeAsync(1_500);
    expect(markCalls()).toHaveLength(1);
    expect(sentArgs(markCalls()[0]!), 'the newest instant wins the write').toEqual([
      'b-batch',
      2_000,
    ]);
  });
});
