// The web server function's delegation gate (#115): updateBoard accepts an
// accessDelegation patch from workspace owners/admins only — a plain member
// is rejected BEFORE any write happens. The UI hides the switch for members
// (BoardSettings, pinned there) and MCP update_board enforces the same rule
// in the edge function; this pins the web half at the module boundary, so
// no stack is needed. The Supabase client is stubbed; the test pins the
// SHAPE, not the database.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

// The fixture state the stubbed client reads; reset per test.
const state = vi.hoisted(() => ({
  /** The authenticated user's id (null → no session). */
  userId: '4cc1d2e3-7b55-4a4f-8d42-c15b3e6f8a12' as string | null,
  /** The caller's workspace role (null → not a member at all). */
  role: 'member' as string | null,
  /** Every boards.update the function issued. */
  updates: [] as { values: Record<string, unknown>; where: Record<string, unknown> }[],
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
        data: { user: state.userId ? { id: state.userId } : null },
      }),
    },
    // The event log's RPC (best-effort, failures swallowed upstream).
    rpc: async () => ({ error: null }),
    from: (table: string) => {
      if (table === 'boards') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { workspace_id: 'ws-1' } }),
            }),
          }),
          update: (values: Record<string, unknown>) => ({
            eq: (column: string, value: unknown) => {
              state.updates.push({ values, where: { [column]: value } });
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      if (table === 'workspace_members') {
        const chain = {
          eq: () => chain,
          maybeSingle: async () => ({ data: state.role === null ? null : { role: state.role } }),
        };
        return { select: () => chain };
      }
      throw new Error(`unexpected table in test: ${table}`);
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

const BOARD_ID = '5eed0000-0000-4000-8003-000000000115';

beforeEach(() => {
  state.updates.length = 0;
  state.userId = '4cc1d2e3-7b55-4a4f-8d42-c15b3e6f8a12';
  state.role = 'member';
});

describe('updateBoard access-delegation gate (#115)', () => {
  it('rejects a plain member before any write lands', async () => {
    await expect(
      runInScope(() => updateBoard(BOARD_ID, { accessDelegation: true })),
    ).rejects.toThrow('Only owners and admins can change who may grant board access');
    expect(state.updates).toEqual([]);
  });

  it('rejects a non-member the same way', async () => {
    state.role = null;
    await expect(
      runInScope(() => updateBoard(BOARD_ID, { accessDelegation: false })),
    ).rejects.toThrow('Only owners and admins can change who may grant board access');
    expect(state.updates).toEqual([]);
  });

  it.each(['admin', 'owner'] as const)('lets a workspace %s flip it', async (role) => {
    state.role = role;
    await expect(
      runInScope(() => updateBoard(BOARD_ID, { accessDelegation: true })),
    ).resolves.toBeUndefined();
    expect(state.updates).toEqual([
      { values: { access_delegation: true }, where: { id: BOARD_ID } },
    ]);
  });

  it('leaves the other fields unguarded — a member may still rename', async () => {
    await expect(
      runInScope(() => updateBoard(BOARD_ID, { name: 'Fresh name' })),
    ).resolves.toBeUndefined();
    expect(state.updates).toEqual([{ values: { name: 'Fresh name' }, where: { id: BOARD_ID } }]);
  });
});
