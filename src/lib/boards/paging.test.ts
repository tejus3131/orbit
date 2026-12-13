// The paging reads (#225), pinned at the module boundary: the web
// surfaces cap their newest page (100 chat messages / 100 timeline
// events / 50 inbox rows — the comments' 30 page predates this and
// already pages) and older items load on demand. The Supabase client is
// stubbed; the test pins the REQUEST SHAPE — the cursor each read sends,
// not the database.
// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

/** The URL query strings every fetch carried. */
const queries = vi.hoisted(() => ({ built: [] as string[] }));

vi.mock('../../server/supabase', () => ({
  createSupabaseRequestClient: () => {
    // A chainable PostgREST query builder: every filter appends its URL
    // fragment; the builder is thenable, as the real client is.
    const makeBuilder = (from: string) => {
      const parts: string[] = [from];
      const chain: Record<string, unknown> = {
        select: (s: string) => (parts.push(`select=${s}`), chain),
        eq: (col: string, v: unknown) => (parts.push(`${col}=eq.${v}`), chain),
        lt: (col: string, v: unknown) => (parts.push(`${col}=lt.${v}`), chain),
        is: (col: string, v: unknown) => (parts.push(`${col}=is.${v}`), chain),
        or: (f: string) => (parts.push(`or=(${f})`), chain),
        order: (col: string, o: Record<string, unknown>) => (
          parts.push(`order=${col}.${JSON.stringify(o)}`),
          chain
        ),
        limit: (n: number) => (parts.push(`limit=${n}`), chain),
        then: (resolve: (v: unknown) => void) => {
          queries.built.push(parts.join('?'));
          resolve({ data: [], error: null });
        },
      };
      return chain;
    };
    return {
      auth: {
        // requireUser's local gate: a verified session, no round trip.
        getClaims: async () => ({
          data: { claims: { sub: '4cc1d2e3-7b55-4a4f-8d42-c15b3e6f8a12' } },
          error: null,
        }),
      },
      from: makeBuilder,
    };
  },
  createSupabaseServiceClient: () => ({ from: () => undefined }),
}));

// notifications.ts's module graph pulls the push fan-out (server-only)
// and the boards barrel (whose stream side imports the client env
// module, which the node project never stubs); the paging reads need
// neither — stub both out of the graph.
vi.mock('../../server/notify', () => ({ pushNotifications: vi.fn(async () => {}) }));
vi.mock('../boards', () => ({
  producerControls: () => ({ wake: undefined, pending: false, dead: false, onChanged: () => {} }),
}));

import { getCardEvents } from './events';
import { getBoardChatPage } from './chat';
import { getMyInboxPage, getMyInbox } from '../notifications';

// 'use server' functions refuse to run outside the request scope — the
// framework's AsyncLocalStorage under a Symbol.for key, the same harness
// as search.test.ts.
const requestScope = new AsyncLocalStorage<RequestEvent>();
beforeAll(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('solid.RequestContext')] = requestScope;
});

beforeEach(() => {
  queries.built.length = 0;
});

const runInScope = <T>(fn: () => Promise<T>): Promise<T> =>
  requestScope.run(createRequestEvent(new Request('https://preview.orbit.test/paging')), fn);

describe('getCardEvents', () => {
  it('caps the cold page at the newest 100', async () => {
    await runInScope(() => getCardEvents('1a571b9d-9f4c-4f0a-9b3a-1c2d3e4f5a61'));
    const q = queries.built[0];
    expect(q).toContain('events?');
    expect(q).toContain('order=id.');
    expect(q).toContain('limit=100');
    expect(q).not.toContain('lt.');
  });

  it('pages older trail rows below the loaded id (#225)', async () => {
    await runInScope(() => getCardEvents('1a571b9d-9f4c-4f0a-9b3a-1c2d3e4f5a61', 42));
    const q = queries.built[0];
    expect(q).toContain('id=lt.42');
    expect(q).toContain('order=id.');
    expect(q).toContain('limit=100');
  });
});

describe('getBoardChatPage', () => {
  it('pages older messages below the loaded send sequence (#225)', async () => {
    await runInScope(() => getBoardChatPage('2b682c0e-0a5d-4a1b-0c4b-2d3e4f5a6b72', 7));
    const q = queries.built[0];
    expect(q).toContain('messages?');
    expect(q).toContain('card_id=is.null');
    expect(q).toContain('board_id=eq.2b682c0e-0a5d-4a1b-0c4b-2d3e4f5a6b72');
    expect(q).toContain('seq=lt.7');
    expect(q).toContain('order=seq.');
    expect(q).toContain('limit=100');
  });
});

describe('getMyInboxPage', () => {
  const cursor = {
    createdAt: '2026-12-01T10:00:00+00:00',
    id: '3c793d1f-1b6e-4b2c-1d5c-3e4f5a6b7c83',
  };

  it('pages below the composite (created_at, id) cursor (#225)', async () => {
    await runInScope(() => getMyInboxPage(cursor));
    const q = queries.built[0];
    expect(q).toContain('notifications?');
    expect(q).toContain(
      'or=(and(created_at.eq."2026-12-01T10:00:00+00:00",id.lt."3c793d1f-1b6e-4b2c-1d5c-3e4f5a6b7c83"),created_at.lt."2026-12-01T10:00:00+00:00")',
    );
    // The cursor's order: newest first on both columns, so the page and
    // the cursor agree on what "before" means.
    expect(q).toContain('order=created_at.');
    expect(q).toContain('order=id.');
    expect(q).toContain('limit=50');
  });

  it('keeps the live inbox read uncursored at the newest 50', async () => {
    await runInScope(() => getMyInbox());
    const q = queries.built[0];
    expect(q).toContain('notifications?');
    expect(q).not.toContain('or=(');
    expect(q).toContain('limit=50');
  });
});
