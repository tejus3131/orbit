// Network-condition helpers for the matrix journeys (card #151): the
// slow-3G throttle, the flaky-hop fault injector, and the expired
// session fixture. Each drives the browser's own seams — CDP network
// emulation, Playwright routing, the Supabase auth cookies — so the
// app sees the condition exactly as a bad network presents it, and no
// application seam is touched.
import { readFileSync } from 'node:fs';
import type { BrowserContext, Cookie, Page, Route } from '@playwright/test';

import { authFile, type Role } from './seed';

// ── slow 3G (CDP throttling) ───────────────────────────────────────────

/**
 * Chrome DevTools' "Slow 3G" preset: 400 ms RTT and 400 kbps each way
 * — the classic train-tunnel network. Applies to every request the
 * page makes (document, assets, server functions, REST) and clears
 * with the context.
 */
export async function slow3G(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    // DevTools' own numbers: ms of latency, bytes/second of throughput.
    latency: 400,
    downloadThroughput: (400 * 1024) / 8,
    uploadThroughput: (400 * 1024) / 8,
  });
}

// ── flaky hops (route-level fault injection) ───────────────────────────

/** How an injected fault fails the request. `reset` and `drop` are
 *  transport failures (no server answer — the connection died mid
 *  hop); `503` is the server answering "not me". */
export type FlakyFault = 'reset' | 'drop' | '503';

/**
 * Fail the first `faults.length` server-function POSTs whose body
 * carries `marker` (the journey's run id), then let every later one
 * through untouched. Only the journey's own writes are touched — the
 * page itself keeps working, the way a flaky hop really behaves.
 *
 * Returns a `clear()` that removes the route; call it before asserting
 * recovery so the fault window has a definite end.
 */
export async function flakyWrites(
  page: Page,
  marker: string,
  faults: readonly FlakyFault[],
): Promise<{ clear: () => Promise<void> }> {
  const pattern = '**/_server/**';
  let seen = 0;
  const inject = (route: Route) => {
    const request = route.request();
    const data = request.postData() ?? '';
    if (request.method() === 'POST' && data.includes(marker) && seen < faults.length) {
      const fault = faults[seen++]!;
      if (fault === '503') {
        return route.fulfill({ status: 503, contentType: 'text/plain', body: 'e2e injected 503' });
      }
      return route.abort(fault === 'reset' ? 'connectionreset' : 'internetdisconnected');
    }
    return route.fallback();
  };
  await page.route(pattern, inject);
  return {
    clear: async () => {
      await page.unroute(pattern, inject);
    },
  };
}

// ── the connection dies mid-send ───────────────────────────────────────

/**
 * The connection dies while a write is being sent: the first server-function
 * POST carrying `marker` never reaches the server, and the browser is offline
 * from then on. Offline is read-only (ADR-0026), so this is the one way a
 * change ends up waiting on the device.
 */
export async function dropMidSend(context: BrowserContext, marker: string): Promise<void> {
  let dropped = false;
  await context.route('**/_server/**', async (route) => {
    const request = route.request();
    if (dropped || request.method() !== 'POST' || !request.postData()?.includes(marker)) {
      return route.fallback();
    }
    dropped = true;
    await context.setOffline(true);
    await route.abort('connectionfailed');
  });
}

// ── the expired-session fixture ────────────────────────────────────────

/** The Supabase session cookies (chunked names included:
 *  `sb-…-auth-token`, `sb-…-auth-token.0`, …). */
const AUTH_COOKIE = /^sb-.*-auth-token(?:\.\d+)?$/;

/** @supabase/ssr's own chunk size: values longer than this split into
 *  `.0`, `.1`, … cookies so each stays under the 4096-byte cookie cap. */
const COOKIE_CHUNK = 3180;

type StoredSession = { access_token: string; refresh_token: string } & Record<string, unknown>;

/**
 * A session that expired beyond refresh: the access token becomes a
 * structurally valid JWT past its `exp` with an unusable signature,
 * and the refresh token becomes garbage — so the local gate
 * (getClaims) and the refresh it attempts both refuse, which is the
 * state a tab left open overnight is in. Same session object, same
 * encoding — only the two tokens change.
 */
function expiredSession(session: StoredSession): StoredSession {
  const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const expiredJwt = [
    b64url({ alg: 'HS256', typ: 'JWT' }),
    // exp an hour in the past: past any refresh the server would honor.
    b64url({ sub: 'e2e-expired-session-fixture', exp: Math.floor(Date.now() / 1000) - 3600 }),
    'e2e-expired-session-fixture-signature',
  ].join('.');
  return {
    ...session,
    access_token: expiredJwt,
    refresh_token: 'e2e-expired-refresh-token-fixture',
  };
}

/** @supabase/ssr's base64url marker: a value stored as
 *  `base64-<base64url(JSON)>` (chunk 0 carries the prefix inline). */
const BASE64_PREFIX = 'base64-';

/**
 * The cookie list with the session expired: the auth cookies (every
 * chunk) are replaced by the tampered session, re-encoded exactly the
 * way it was stored and re-chunked at the same boundary.
 */
function expiredAuthCookies(cookies: Cookie[]): Cookie[] {
  const auth = cookies
    .filter((c) => AUTH_COOKIE.test(c.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (auth.length === 0) {
    throw new Error('e2e: no Supabase session cookie in the storage state');
  }
  const base = auth[0]!.name.replace(/\.\d+$/, '');
  const model = auth[0]!;
  const joined = auth
    .map((c) => c.value)
    .join('')
    .trim();

  // Plain JSON (not this app's shape, but accepted) or
  // `base64-<base64url(JSON)>` — @supabase/ssr's storage format.
  const decode = (): { session: StoredSession; base64: boolean } => {
    if (joined.startsWith(BASE64_PREFIX)) {
      return {
        session: JSON.parse(
          Buffer.from(joined.slice(BASE64_PREFIX.length), 'base64url').toString('utf8'),
        ) as StoredSession,
        base64: true,
      };
    }
    return { session: JSON.parse(joined) as StoredSession, base64: false };
  };
  const { session, base64 } = decode();
  if (typeof session.access_token !== 'string') {
    throw new Error('e2e: the session cookie holds no access token');
  }

  const raw = JSON.stringify(expiredSession(session));
  const value = base64 ? ((BASE64_PREFIX + Buffer.from(raw).toString('base64url')) as string) : raw;
  const chunks = value.match(new RegExp(`.{1,${COOKIE_CHUNK}}`, 'g')) ?? [value];
  const rebuilt: Cookie[] = chunks.map((chunk, i) => ({
    ...model,
    // One chunk keeps the plain name, several take @supabase/ssr's
    // `.0`, `.1` suffixes — the reader concatenates in chunk order.
    name: chunks.length === 1 ? base : `${base}.${i}`,
    value: chunk,
  }));
  return [...cookies.filter((c) => !AUTH_COOKIE.test(c.name)), ...rebuilt];
}

/**
 * Expire the session a LIVE context is signed in with — the tab
 * outlives its session. The next request the server sees carries the
 * dead tokens, exactly as an expired session presents itself.
 */
export async function expireSession(context: BrowserContext): Promise<void> {
  await context.addCookies(expiredAuthCookies(await context.cookies()));
}

/**
 * REMOVE every `sb-` cookie a live context is signed in with — the
 * devtools story (#251): the whole `sb-` jar deleted while the tab
 * stays open. Distinct from `expireSession`: nothing is left to refuse,
 * the session is simply absent, the way a cleared cookie jar presents.
 */
export async function removeSession(context: BrowserContext): Promise<void> {
  await context.clearCookies({ name: /^sb-/ });
}

/**
 * A full storage state for `role` with the session expired — for
 * journeys that START signed out-by-expiry. Reads the state the setup
 * project saved, so the setup project must have run first.
 */
export function expiredStorageState(role: Role): { cookies: Cookie[]; origins: [] } {
  const state = JSON.parse(readFileSync(authFile(role), 'utf8')) as { cookies: Cookie[] };
  return { cookies: expiredAuthCookies(state.cookies), origins: [] };
}
