// The web wrapper's half of the board write path (#130): updateBoard
// routes every patch through the per-op mcp_update_board function — the
// same single write path the MCP update_board tool runs. The
// access-delegation gate itself (workspace owners/admins only, #115)
// lives in the op now and is pinned in SQL (17_board_write_path.test.sql);
// this pins the wrapper at the module boundary: the flag rides the op
// call, the op's typed refusal surfaces as a catalogue error, the
// delegation branch still demands a fresh Auth session (#127), and an
// empty patch never reaches the database. The Supabase client is
// stubbed; the test pins the SHAPE, not the database.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

// The fixture state the stubbed client reads; reset per test.
const state = vi.hoisted(() => ({
  /** The authenticated user's id (null → no session). */
  userId: '4cc1d2e3-7b55-4a4f-8d42-c15b3e6f8a12' as string | null,
  /** requireFreshUser's outcome for the delegation branch. */
  fresh: true as boolean,
  /** Every rpc the wrapper issued. */
  rpcCalls: [] as { fn: string; args: Record<string, unknown> }[],
  /** The op's delegation-gate outcome, simulated on the next call. */
  refuseDelegation: false,
}));

vi.mock('./supabase', () => ({
  createSupabaseRequestClient: () => ({
    auth: {
      // The local gate (requireUser): verified claims, no Auth round trip.
      getClaims: async () => ({
        data: state.userId ? { claims: { sub: state.userId } } : null,
        error: null,
      }),
      // The fresh gate (requireFreshUser) the delegation branch uses.
      getUser: async () => ({
        data: { user: state.fresh && state.userId ? { id: state.userId } : null },
      }),
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      if (fn === 'mcp_update_board' && state.refuseDelegation) {
        // The op's gate refusing a plain member, exactly as orb_raise
        // arrives through PostgREST: handle in message, payload in details.
        return {
          error: {
            message: 'ORB_FORBIDDEN',
            details: JSON.stringify({
              code: 'FORBIDDEN',
              message: 'Only owners and admins can change who may grant board access',
            }),
          },
        };
      }
      return { error: null };
    },
  }),
  createSupabaseServiceClient: () => {
    throw new Error('not used in this test');
  },
}));

// boards.ts also pulls these in for its other functions; this test never
// reaches them, but the module must load — stub the side-effectful halves.
vi.mock('../lib/telemetry', () => ({ captureSyncResync: vi.fn() }));
vi.mock('../server/notify', () => ({
  filterInaccessible: vi.fn(),
  mentionedTeams: () => [],
  mentionedUsers: () => [],
  mentionsAll: () => false,
  notifyChatActivity: vi.fn(),
  pushNotifications: vi.fn(),
}));

import { updateBoard } from '../lib/boards';
import { errorCodeOf } from '../lib/errors/catalogue';
import { AUTH_REQUIRED_MESSAGE } from '../lib/auth-required';

// The request scope is the framework's AsyncLocalStorage under a
// Symbol.for key (the deliberate global contract getRequestEvent reads —
// same harness as auth-provider.test.ts). 'use server' functions refuse
// to run outside it.
const requestScope = new AsyncLocalStorage<RequestEvent>();
beforeAll(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('solid.RequestContext')] = requestScope;
});
const runInScope = <T>(fn: () => Promise<T>): Promise<T> =>
  requestScope.run(createRequestEvent(new Request('https://preview.orbit.test/b/x')), fn);

const USER_ID = '4cc1d2e3-7b55-4a4f-8d42-c15b3e6f8a12';
const BOARD_ID = '5eed0000-0000-4000-8003-000000000115';

beforeEach(() => {
  state.rpcCalls.length = 0;
  state.userId = USER_ID;
  state.fresh = true;
  state.refuseDelegation = false;
});

describe('updateBoard through the per-op function (#130)', () => {
  it('sends the delegation flag through the op — the gate is the op’s, not the wrapper’s', async () => {
    await expect(
      runInScope(() => updateBoard(BOARD_ID, { accessDelegation: true })),
    ).resolves.toBeUndefined();
    expect(state.rpcCalls).toEqual([
      {
        fn: 'mcp_update_board',
        args: { p_user_id: USER_ID, p_arg: { board_id: BOARD_ID, access_delegation: true } },
      },
    ]);
  });

  it('surfaces the op’s typed refusal as a catalogue error', async () => {
    state.refuseDelegation = true;
    const err = await runInScope(() => updateBoard(BOARD_ID, { accessDelegation: true })).then(
      () => null,
      (e: unknown) => e,
    );
    expect(errorCodeOf(err)).toBe('FORBIDDEN');
    expect((err as Error).message).toBe(
      'Only owners and admins can change who may grant board access',
    );
  });

  it('demands a fresh session for the delegation branch (#127) — no op call without one', async () => {
    state.fresh = false;
    await expect(
      runInScope(() => updateBoard(BOARD_ID, { accessDelegation: true })),
    ).rejects.toThrow(AUTH_REQUIRED_MESSAGE);
    expect(state.rpcCalls).toEqual([]);
  });

  it('rides the same op for renames — the other fields stay unguarded', async () => {
    await expect(
      runInScope(() => updateBoard(BOARD_ID, { name: 'Fresh name' })),
    ).resolves.toBeUndefined();
    expect(state.rpcCalls).toEqual([
      {
        fn: 'mcp_update_board',
        args: { p_user_id: USER_ID, p_arg: { board_id: BOARD_ID, name: 'Fresh name' } },
      },
    ]);
  });

  it('skips the op entirely for an empty patch', async () => {
    await expect(runInScope(() => updateBoard(BOARD_ID, {}))).resolves.toBeUndefined();
    expect(state.rpcCalls).toEqual([]);
  });
});
