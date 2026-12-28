// @vitest-environment node
// The Server-Timing contract (card #125): every server-function request
// carries auth / db / total durations plus the Supabase round-trip
// count — and nothing else. The header is the one surface that must
// never leak internals (no SQL, no ids, no paths), so the tests pin
// both halves: what it contains and what it can never contain.
import { describe, expect, it, vi } from 'vitest';
import { createRequestEvent } from '@solidjs/web';
import type { StartRequestEvent } from '@solidjs/vite-plugin';

import {
  formatServerTiming,
  serverTiming,
  timedFetch,
  timingBucketOf,
  type ServerTimingTotals,
} from './server-timing';

const URL_SUPABASE = 'https://abcdefgh.supabase.co';

function event(path: string): StartRequestEvent {
  return createRequestEvent(
    new Request(`https://orbit.test${path}`),
  ) as unknown as StartRequestEvent;
}

/** Run the middleware against a canned downstream response. */
async function run(path: string, body = '{"ok":true}') {
  const e = event(path);
  const response = await serverTiming(e, async () => new Response(body, { status: 200 }));
  return { e, response };
}

describe('timingBucketOf', () => {
  it('classifies auth REST calls by path prefix', () => {
    expect(timingBucketOf(`${URL_SUPABASE}/auth/v1/user`)).toBe('auth');
    expect(timingBucketOf(`${URL_SUPABASE}/auth/v1/token?grant_type=xxx`)).toBe('auth');
  });

  it('classifies data calls (REST, RPC, storage) as db', () => {
    expect(timingBucketOf(`${URL_SUPABASE}/rest/v1/boards?select=*`)).toBe('db');
    expect(timingBucketOf(`${URL_SUPABASE}/rest/v1/rpc/get_board`)).toBe('db');
    expect(timingBucketOf(`${URL_SUPABASE}/storage/v1/object/sign/avatars/x`)).toBe('db');
  });

  it('falls back to db for an unparseable URL', () => {
    expect(timingBucketOf('not a url')).toBe('db');
  });
});

describe('formatServerTiming', () => {
  it('emits auth, db, total and the round-trip count', () => {
    const totals: ServerTimingTotals = { authMs: 12.34, dbMs: 87, trips: 6, parts: [] };
    expect(formatServerTiming(totals, 101.5)).toBe(
      'auth;dur=12.3, db;dur=87, total;dur=101.5, supabase;desc="round-trips=6"',
    );
  });

  it('contains only timing tokens — no SQL, ids or paths can ride it', () => {
    const totals: ServerTimingTotals = { authMs: 1, dbMs: 2, trips: 3, parts: [] };
    const value = formatServerTiming(totals, 4);
    // Grammar pin: metric names, dur numbers, one desc with a count.
    expect(value).toMatch(
      /^auth;dur=[\d.]+, db;dur=[\d.]+, total;dur=[\d.]+, supabase;desc="round-trips=\d+"$/,
    );
    expect(value).not.toMatch(/select|insert|update|delete|5eed|uuid|token|http/i);
  });
});

describe('timedFetch', () => {
  it('counts every round trip into its bucket, errors included', async () => {
    const totals: ServerTimingTotals = { authMs: 0, dbMs: 0, trips: 0, parts: [] };
    const calls: string[] = [];
    const fake = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      if (calls.length === 3) throw new Error('boom');
      return new Response('{}');
    });
    vi.stubGlobal('fetch', fake);

    const wrapped = timedFetch(totals);
    await wrapped(`${URL_SUPABASE}/auth/v1/user`);
    await wrapped(`${URL_SUPABASE}/rest/v1/boards`);
    await expect(wrapped(`${URL_SUPABASE}/rest/v1/cards`)).rejects.toThrow('boom');

    expect(totals.trips).toBe(3); // the failed call is still a round trip
    expect(totals.authMs).toBeGreaterThanOrEqual(0);
    expect(totals.dbMs).toBeGreaterThanOrEqual(0);
    expect(fake).toHaveBeenCalledTimes(3);
    expect(calls[0]).toContain('/auth/v1/user');
    vi.unstubAllGlobals();
  });
});

describe('serverTiming middleware', () => {
  it('appends the header to a server-function request and keeps the body', async () => {
    const { e, response } = await run('/_server/src%2Flib%2Fboards.ts%23getBoards');
    expect(e.locals.serverTiming).toBeDefined();
    const header = response.headers.get('Server-Timing')!;
    expect(header).toMatch(/^auth;dur=/);
    expect(header).toContain('supabase;desc="round-trips=0"');
    expect(await response.text()).toBe('{"ok":true}');
    expect(response.status).toBe(200);
  });

  it('leaves non-server-function requests untouched', async () => {
    const { e, response } = await run('/b/some-board');
    expect(e.locals.serverTiming).toBeUndefined();
    expect(response.headers.has('Server-Timing')).toBe(false);
  });

  it('appends to — never replaces — a downstream Server-Timing header', async () => {
    const e = event('/_server/data/some-read');
    const response = await serverTiming(
      e,
      async () =>
        new Response('{}', {
          headers: { 'Server-Timing': 'solid-invocation;dur=5.2;desc="x > y"' },
        }),
    );
    // Headers.get joins repeated headers with ", " — both entries ride.
    const value = response.headers.get('Server-Timing')!;
    expect(value).toContain('solid-invocation;dur=5.2;desc="x > y"');
    expect(value).toMatch(/auth;dur=[\d.]+/);
  });
});
