// searchCards' contract (#225), pinned at the module boundary: the query
// is scoped to the given workspace, and the tag facet applies in SQL —
// before the 200-row cap — so a filtered search can no longer miss
// matches beyond the newest 200 cards. The Supabase client is stubbed;
// the test pins the REQUEST SHAPE, not the database.
// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

/** The URL query strings every cards fetch carried. */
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
        in: (col: string, vs: unknown[]) => (parts.push(`${col}=in.(${vs.join(',')})`), chain),
        is: (col: string, v: unknown) => (parts.push(`${col}=is.${v}`), chain),
        not: (col: string, op: string, v: unknown) => (parts.push(`${col}=not.${op}.${v}`), chain),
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
}));

import { searchCards } from './search';

// 'use server' functions refuse to run outside the request scope — the
// framework's AsyncLocalStorage under a Symbol.for key, the same harness
// as board-delegation.test.ts.
const requestScope = new AsyncLocalStorage<RequestEvent>();
beforeAll(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('solid.RequestContext')] = requestScope;
});

beforeEach(() => {
  queries.built.length = 0;
});

const runInScope = <T>(fn: () => Promise<T>): Promise<T> =>
  requestScope.run(createRequestEvent(new Request('https://preview.orbit.test/search')), fn);

describe('searchCards', () => {
  it('scopes the query to the given workspace', async () => {
    await runInScope(() => searchCards('ws-1', {}));
    expect(queries.built.length).toBe(1);
    expect(queries.built[0]).toContain('boards.workspace_id=eq.ws-1');
  });

  it('applies the tag filter in SQL, before the cap', async () => {
    await runInScope(() => searchCards('ws-1', { tagIds: ['tag-a', 'tag-b'] }));
    const q = queries.built[0];
    expect(q).toContain('card_tags.tag_id=in.(tag-a,tag-b)');
    // The cap rides the same fetch — the filter is not a post-pass on a
    // capped result set.
    expect(q).toContain('limit=200');
  });

  it('applies the untagged filter in SQL, before the cap', async () => {
    await runInScope(() => searchCards('ws-1', { untagged: true }));
    const q = queries.built[0];
    // The embed anti-join: a card matches when no card_tags row exists.
    expect(q).toContain('card_tags=is.null');
    expect(q).toContain('limit=200');
  });

  it('expresses the mixed assignee facet in SQL, before the cap', async () => {
    await runInScope(() => searchCards('ws-1', { assigneeIds: ['user-a', '__none'] }));
    // The people's ids come from the same pre-fetch as the pure case…
    expect(queries.built[0]).toContain('team_id=in.(user-a)');
    // …and the union narrows the capped fetch: the ids at the root (no
    // embed column inside or=() — PostgREST rejects it) OR the embed
    // anti-join for the unassigned half.
    const q = queries.built[1];
    expect(q).toContain('or=(id.in.(');
    expect(q).toContain(',card_assignees.is.null)');
    expect(q).toContain('limit=200');
  });

  it('caps text matches at 200 rows', async () => {
    await runInScope(() => searchCards('ws-1', { query: 'drift' }));
    expect(queries.built[0]).toContain('limit=200');
  });
});
