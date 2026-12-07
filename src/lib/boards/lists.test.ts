// The list write path's #272 contract, pinned at the module boundary:
// an over-length description is REFUSED with the catalogue's VALIDATION
// shape — never cut (the cleanBody rule from #225, one cap over) — and
// the same checker gives the editing surface its pre-send message. The
// Supabase client is stubbed; the test pins the REQUEST SHAPE, not the
// database.
// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

/** The rpc calls updateList made: name, then the argument object. */
const rpcs = vi.hoisted(() => ({
  made: [] as Array<{ name: string; args: Record<string, unknown> }>,
}));

vi.mock('../../server/supabase', () => ({
  createSupabaseRequestClient: () => ({
    auth: {
      // requireUser's local gate: a verified session, no round trip.
      getClaims: async () => ({
        data: { claims: { sub: '4cc1d2e3-7b55-4a4f-8d42-c15b3e6f8a12' } },
        error: null,
      }),
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcs.made.push({ name, args });
      return { data: null, error: null };
    },
  }),
}));

import { updateList } from './lists';
import { listDescriptionError, LIST_DESCRIPTION_MAX } from './helpers';
import { readOrbitError } from '../errors/catalogue';

// 'use server' functions refuse to run outside the request scope — the
// framework's AsyncLocalStorage under a Symbol.for key, the same harness
// as search.test.ts.
const requestScope = new AsyncLocalStorage<RequestEvent>();
beforeAll(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('solid.RequestContext')] = requestScope;
});

const LIST_ID = '7a55b8a6-6b1e-4c9d-9a55-0f1e2d3c4b5a';

const runInScope = <T>(fn: () => Promise<T>): Promise<T> =>
  requestScope.run(createRequestEvent(new Request('https://preview.orbit.test/b/x')), fn);

beforeEach(() => {
  rpcs.made.length = 0;
});

describe('updateList description refusal (#272)', () => {
  it('refuses a description over 2,000 code points with the catalogue VALIDATION shape', async () => {
    const over = 'a'.repeat(LIST_DESCRIPTION_MAX + 1);
    let caught: unknown;
    await runInScope(() =>
      updateList(LIST_ID, { description: over }).catch((err) => {
        caught = err;
      }),
    );
    const info = readOrbitError(caught);
    expect(info?.code).toBe('VALIDATION');
    expect(info?.message).toContain('at most 2,000 characters');
    expect(info?.message).toContain('2,001');
    // Refused before the write — nothing reached the database.
    expect(rpcs.made.length).toBe(0);
  });

  it('counts code points, not UTF-16 units — a run of emoji over the cap refuses', async () => {
    // 2,001 emoji are 4,002 UTF-16 units: a .length check would refuse
    // far under the cap's intent, and code points match the database's
    // char_length.
    const emoji = '🌊'.repeat(LIST_DESCRIPTION_MAX + 1);
    let caught: unknown;
    await runInScope(() =>
      updateList(LIST_ID, { description: emoji }).catch((err) => {
        caught = err;
      }),
    );
    expect(readOrbitError(caught)?.code).toBe('VALIDATION');
    expect(rpcs.made.length).toBe(0);
  });

  it('sends a description exactly at the cap whole — never sliced', async () => {
    const atCap = 'x'.repeat(LIST_DESCRIPTION_MAX);
    await runInScope(() => updateList(LIST_ID, { description: atCap }));
    expect(rpcs.made.length).toBe(1);
    expect(rpcs.made[0]!.name).toBe('mcp_update_list');
    const arg = rpcs.made[0]!.args.p_arg as Record<string, unknown>;
    expect(arg.description).toBe(atCap);
    expect(String(arg.description).length).toBe(LIST_DESCRIPTION_MAX);
  });

  it('leaves the name path alone — cleanText still truncates at 80', async () => {
    await runInScope(() => updateList(LIST_ID, { name: 'n'.repeat(100) }));
    const arg = rpcs.made[0]!.args.p_arg as Record<string, unknown>;
    expect(String(arg.name).length).toBe(80);
  });
});

describe("listDescriptionError (the editing surface's pre-send check)", () => {
  it('passes under the cap and at it', () => {
    expect(listDescriptionError('a short note')).toBeNull();
    expect(listDescriptionError('x'.repeat(LIST_DESCRIPTION_MAX))).toBeNull();
  });

  it('returns the actionable message over the cap — the count against the limit', () => {
    const message = listDescriptionError('y'.repeat(LIST_DESCRIPTION_MAX + 5));
    expect(message).toContain('at most 2,000 characters');
    expect(message).toContain('2,005');
  });

  it('counts emoji as one character each', () => {
    expect(listDescriptionError('🌊'.repeat(LIST_DESCRIPTION_MAX))).toBeNull();
    expect(listDescriptionError('🌊'.repeat(LIST_DESCRIPTION_MAX + 1))).not.toBeNull();
  });
});
