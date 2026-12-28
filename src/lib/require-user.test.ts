// require-user's contract (card #127), proven against the real
// @supabase/ssr + auth-js stack rather than mocks of the unit under
// test: a stubbed fetch is the only seam. Part one drives the wire:
// local verification (no /user round trip, one cached JWKS fetch),
// rejection of expired and tampered tokens, the documented fallback to
// a network call when the project signs symmetrically, and the refresh
// path (an expiring access token with a valid refresh token is
// refreshed and the rotated cookies are written). Part two pins the
// policy split at the module boundary: a session that still verifies
// locally but is revoked server-side is refused by a sensitive action
// and served by an everyday one.
// @vitest-environment node
import { createServerClient } from '@supabase/ssr';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { requireFreshUser, requireUser } from './require-user';

// ── part one: the wire ───────────────────────────────────────────────────────

const URL_ROOT = 'https://test-orbit.supabase.co';

/** ES256 signing material: one keypair per process, real WebCrypto. */
async function es256Keys(kid: string) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    jwk: { ...jwk, kid, alg: 'ES256' },
    sign: async (payload: string) =>
      toB64Url(
        new Uint8Array(
          await crypto.subtle.sign(
            { name: 'ECDSA', hash: 'SHA-256' },
            pair.privateKey,
            new TextEncoder().encode(payload),
          ),
        ),
      ),
  };
}

const toB64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

const fromB64Url = (value: string): Uint8Array =>
  Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

type TokenInput = {
  sub?: string;
  exp: number;
  /** Omit kid/alg pairing for the symmetric case. */
  alg: 'ES256' | 'HS256';
  kid?: string;
  /** Break the signature to simulate tampering. */
  tamper?: boolean;
};

async function craftToken(input: TokenInput, keys: { sign: (p: string) => Promise<string> }) {
  const header = { typ: 'JWT', alg: input.alg, ...(input.kid ? { kid: input.kid } : {}) };
  const payload = {
    sub: input.sub ?? '11111111-1111-1111-1111-111111111111',
    iss: `${URL_ROOT}/auth/v1`,
    aud: 'authenticated',
    role: 'authenticated',
    aal: 'aal1',
    session_id: '22222222-2222-2222-2222-222222222222',
    exp: input.exp,
    iat: Math.floor(Date.now() / 1000) - 60,
    email: 'someone@example.com',
    user_metadata: {},
    app_metadata: {},
  };
  const signingInput = `${toB64Url(new TextEncoder().encode(JSON.stringify(header)))}.${toB64Url(
    new TextEncoder().encode(JSON.stringify(payload)),
  )}`;
  const signature = await keys.sign(signingInput);
  const broken = tamperSignature(signature);
  return `${signingInput}.${input.tamper ? broken : signature}`;
}

/** A different-but-wellformed signature: flips a signature byte, keeping
 *  the base64url shape so the failure is cryptographic, not structural. */
function tamperSignature(signature: string): string {
  const bytes = fromB64Url(signature);
  bytes[0] = bytes[0] ^ 0xff;
  return toB64Url(bytes);
}

const HOUR = 3600;

/** A session cookie shaped exactly like @supabase/ssr writes it
 *  (base64- + base64url of the JSON, under the cookieOptions name). */
function sessionCookie(accessToken: string, expiresAt: number, refreshToken: string): string {
  const session = {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: expiresAt,
    expires_in: HOUR,
    token_type: 'bearer',
    user: { id: '11111111-1111-1111-1111-111111111111', aud: 'authenticated' },
  };
  return `base64-${toB64Url(new TextEncoder().encode(JSON.stringify(session)))}`;
}

type Stub = {
  client: ReturnType<typeof createServerClient>;
  /** Pathnames the client asked for, in order. */
  calls: string[];
  /** Cookie writes the client made (the response's set-cookie material). */
  setCookies: { name: string; value: string }[];
  jar: Map<string, string>;
};

/** A request-scoped ssr client over a stubbed fetch and a cookie jar.
 *  The unique cookie name gives every test its own JWKS cache slot. */
function stubClient(setup: {
  name: string;
  cookie?: string;
  userEndpoint?: Response;
  refreshEndpoint?: Response;
  /** Replaces the JWKS discovery: return a Response, or throw to model
   *  an Auth server that never answered (#251's offline cases). */
  jwks?: () => Response;
}): Stub {
  const calls: string[] = [];
  const setCookies: { name: string; value: string }[] = [];
  const jar = new Map<string, string>();
  if (setup.cookie) jar.set(setup.name, setup.cookie);

  const fetchStub = async (input: RequestInfo | URL): Promise<Response> => {
    const path = new URL(String(input), URL_ROOT).pathname;
    calls.push(path);
    if (path.endsWith('/.well-known/jwks.json')) {
      return setup.jwks ? setup.jwks() : Response.json({ keys: [jwksKey] });
    }
    if (path === '/auth/v1/user') {
      return (
        setup.userEndpoint ??
        Response.json({ id: '11111111-1111-1111-1111-111111111111', email: 'someone@example.com' })
      );
    }
    if (path === '/auth/v1/token') {
      return (
        setup.refreshEndpoint ??
        Response.json(
          {
            access_token: refreshedToken,
            refresh_token: 'rotated-refresh',
            expires_in: HOUR,
            token_type: 'bearer',
            user: { id: '11111111-1111-1111-1111-111111111111', aud: 'authenticated' },
          },
          { status: 200 },
        )
      );
    }
    return new Response('not found', { status: 404 });
  };

  const client = createServerClient(URL_ROOT, 'sb_publishable_test', {
    global: { fetch: fetchStub as never },
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (writes) => {
        for (const { name, value } of writes) {
          if (value === '') jar.delete(name);
          else jar.set(name, value);
          setCookies.push({ name, value });
        }
      },
    },
    cookieOptions: { name: setup.name },
  });
  return { client, calls, setCookies, jar };
}

// One asymmetric keypair for the suite; every stub serves it as the JWKS.
const es256 = await es256Keys('test-kid-1');
const jwksKey = es256.jwk;
const now = Math.floor(Date.now() / 1000);
const validToken = await craftToken({ exp: now + HOUR, alg: 'ES256', kid: 'test-kid-1' }, es256);
const tamperedToken = await craftToken(
  { exp: now + HOUR, alg: 'ES256', kid: 'test-kid-1', tamper: true },
  es256,
);
const refreshedToken = await craftToken(
  { exp: now + HOUR, alg: 'ES256', kid: 'test-kid-1' },
  es256,
);
// The symmetric stack: HS256, no kid — getClaims must fall back to /user.
const symmetric = await es256Keys('unused');
const symmetricToken = await craftToken({ exp: now + HOUR, alg: 'HS256' }, symmetric);

describe('requireUser — local verification', () => {
  it('returns the id from locally verified claims, with no /user round trip', async () => {
    const stub = stubClient({
      name: 'sb-local-auth-token',
      cookie: sessionCookie(validToken, now + HOUR, 'some-refresh'),
    });
    const user = await requireUser(stub.client);
    expect(user).toEqual({ id: '11111111-1111-1111-1111-111111111111' });
    // The whole verification happened off the cached JWKS: the Auth
    // server saw at most the key-discovery fetch, never a /user call.
    expect(stub.calls.filter((path) => path === '/auth/v1/user')).toHaveLength(0);
  });

  it('fetches the JWKS once, then serves every check from the cache', async () => {
    const stub = stubClient({
      name: 'sb-jwks-cache-auth-token',
      cookie: sessionCookie(validToken, now + HOUR, 'some-refresh'),
    });
    await requireUser(stub.client);
    await requireUser(stub.client);
    expect(stub.calls.filter((path) => path.endsWith('/.well-known/jwks.json'))).toHaveLength(1);
  });

  it('returns null for a tampered token', async () => {
    const stub = stubClient({
      name: 'sb-tampered-auth-token',
      cookie: sessionCookie(tamperedToken, now + HOUR, 'some-refresh'),
    });
    expect(await requireUser(stub.client)).toBeNull();
    // The tampered token never reaches the Auth server either.
    expect(stub.calls.filter((path) => path === '/auth/v1/user')).toHaveLength(0);
  });

  it('returns null for an expired token with no usable refresh token', async () => {
    const expired = await craftToken({ exp: now - HOUR, alg: 'ES256', kid: 'test-kid-1' }, es256);
    const stub = stubClient({
      name: 'sb-expired-auth-token',
      cookie: sessionCookie(expired, now - HOUR, 'some-refresh'),
      // The refresh token is dead: the server refuses it.
      refreshEndpoint: new Response(JSON.stringify({ error: 'invalid_grant' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      }),
    });
    expect(await requireUser(stub.client)).toBeNull();
  });

  it('returns null when there is no session cookie at all', async () => {
    const stub = stubClient({ name: 'sb-signed-out-auth-token' });
    expect(await requireUser(stub.client)).toBeNull();
    expect(stub.calls).toHaveLength(0);
  });

  it('returns null for a mangled cookie token instead of throwing', async () => {
    // Valid base64url, nonsense inside — the decode path must answer
    // "no session", not a 500.
    const junk = toB64Url(new TextEncoder().encode('nonsense')).slice(0, 20);
    const mangled = `e30.${junk}.e30`;
    const stub = stubClient({
      name: 'sb-mangled-auth-token',
      cookie: sessionCookie(mangled, now + HOUR, 'some-refresh'),
    });
    expect(await requireUser(stub.client)).toBeNull();
  });

  it('falls back to a network /user call when the project signs symmetrically', async () => {
    // The documented behaviour (auth-js getClaims): without an
    // asymmetric key (HS256, no kid) the SDK validates the JWT at the
    // Auth server, like getUser — correct, just without the round-trip
    // saving. The local stack signs asymmetrically (ES256 + kid,
    // verified against it), so this pins the fallback for projects
    // that do sign symmetrically.
    const stub = stubClient({
      name: 'sb-symmetric-auth-token',
      cookie: sessionCookie(symmetricToken, now + HOUR, 'some-refresh'),
    });
    const user = await requireUser(stub.client);
    expect(user).toEqual({ id: '11111111-1111-1111-1111-111111111111' });
    expect(stub.calls.filter((path) => path === '/auth/v1/user')).toHaveLength(1);
  });
});

describe('requireUser — session refresh', () => {
  it('refreshes an expiring access token and writes the rotated cookies', async () => {
    // Inside the 90s expiry margin the client refreshes before the
    // claims check; the new session must land in the response cookies.
    const expiring = await craftToken({ exp: now + 30, alg: 'ES256', kid: 'test-kid-1' }, es256);
    const stub = stubClient({
      name: 'sb-refresh-auth-token',
      cookie: sessionCookie(expiring, now + 30, 'live-refresh'),
    });
    const user = await requireUser(stub.client);
    expect(user).toEqual({ id: '11111111-1111-1111-1111-111111111111' });
    // The refresh round trip happened…
    expect(stub.calls.filter((path) => path === '/auth/v1/token')).toHaveLength(1);
    // …and the rotated session was written back as a cookie.
    const written = stub.setCookies.find(({ name }) => name === 'sb-refresh-auth-token');
    expect(written?.value).toContain('base64-');
    const session = JSON.parse(
      new TextDecoder().decode(fromB64Url((written?.value ?? '').replace(/^base64-/, ''))),
    ) as { access_token: string; refresh_token: string };
    expect(session.access_token).toBe(refreshedToken);
    expect(session.refresh_token).toBe('rotated-refresh');
    expect(stub.jar.get('sb-refresh-auth-token')).toBe(written?.value);
  });
});

describe('requireUser — an unanswered ask never reads as signed-out (#251)', () => {
  // The session is fine locally (a valid ES256 token); only the Auth
  // ask fails. Before #251 every one of these collapsed to null — the
  // "refreshing offline lands in the signed-out state" bug: an
  // unanswered ask must THROW (transient), so callers reconnect or
  // retry instead of bouncing the visitor to sign-in. auth-js folds
  // all four causes into AuthRetryableFetchError, never a refusal.
  const withJwksFailure = (name: string, jwks: () => Response) =>
    stubClient({ name, cookie: sessionCookie(validToken, now + HOUR, 'some-refresh'), jwks });

  it('a network failure throws instead of reading as no session', async () => {
    const stub = withJwksFailure('sb-offline-net-auth-token', () => {
      throw new TypeError('Failed to fetch');
    });
    const error = await requireUser(stub.client).then(
      () => null,
      (e) => e,
    );
    expect(isAuthRetryableFetchError(error)).toBe(true);
    expect((error as { status?: number }).status).toBe(0);
    // Nothing signed the visitor out or purged their session: the
    // cookie is untouched.
    expect(stub.jar.get('sb-offline-net-auth-token')).toBeTruthy();
    expect(stub.setCookies).toHaveLength(0);
  });

  it('a timeout throws instead of reading as no session', async () => {
    const stub = withJwksFailure('sb-offline-timeout-auth-token', () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    });
    const error = await requireUser(stub.client).then(
      () => null,
      (e) => e,
    );
    expect(isAuthRetryableFetchError(error)).toBe(true);
    expect(stub.setCookies).toHaveLength(0);
  });

  it('an aborted ask throws instead of reading as no session', async () => {
    const stub = withJwksFailure('sb-offline-abort-auth-token', () => {
      throw new DOMException('The operation was aborted', 'AbortError');
    });
    const error = await requireUser(stub.client).then(
      () => null,
      (e) => e,
    );
    expect(isAuthRetryableFetchError(error)).toBe(true);
    expect(stub.setCookies).toHaveLength(0);
  });

  it('a 5xx answer throws instead of reading as no session', async () => {
    const stub = withJwksFailure(
      'sb-offline-5xx-auth-token',
      () =>
        new Response(null, {
          status: 503,
        }),
    );
    const error = await requireUser(stub.client).then(
      () => null,
      (e) => e,
    );
    expect(isAuthRetryableFetchError(error)).toBe(true);
    expect((error as { status?: number }).status).toBe(503);
    expect(stub.setCookies).toHaveLength(0);
  });
});

describe('requireFreshUser — the sensitive gate', () => {
  it('returns the Auth server user for a live session', async () => {
    const stub = stubClient({
      name: 'sb-fresh-auth-token',
      cookie: sessionCookie(validToken, now + HOUR, 'some-refresh'),
    });
    const user = await requireFreshUser(stub.client);
    expect(user?.id).toBe('11111111-1111-1111-1111-111111111111');
    expect(stub.calls.filter((path) => path === '/auth/v1/user')).toHaveLength(1);
  });

  it('returns null when the Auth server refuses the session (revoked)', async () => {
    const stub = stubClient({
      name: 'sb-revoked-auth-token',
      cookie: sessionCookie(validToken, now + HOUR, 'some-refresh'),
      userEndpoint: new Response(JSON.stringify({ message: 'Session expired' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    });
    expect(await requireFreshUser(stub.client)).toBeNull();
  });
});

// ── part two: the policy split ───────────────────────────────────────────────
// A session that still verifies locally (the claims are intact) but has
// been revoked server-side: everyday actions serve it, sensitive actions
// refuse it. The client factory is stubbed at the module boundary, the
// same seam export.test.ts uses.
const { getClaims, getUser, from } = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getUser: vi.fn(),
  from: vi.fn(),
}));

vi.mock('../server/supabase', () => ({
  createSupabaseRequestClient: () => ({
    auth: { getClaims, getUser },
    from,
    // get_my_status (0145) is the one RPC the status read makes.
    rpc: () => Promise.resolve({ data: null, error: null }),
  }),
}));

import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequestEvent, type RequestEvent } from '@solidjs/web';

import { revokeApiToken, renameConnection } from './tokens';
import { getMyStatus } from './status';
import { deleteBoard } from './boards';
import { createTeam, deleteTeam, reinstateTeam } from './teams';

// 'use server' functions refuse to run outside the request scope — the
// same harness board-delegation.test.ts uses.
const requestScope = new AsyncLocalStorage<RequestEvent>();
beforeAll(() => {
  (globalThis as Record<symbol, unknown>)[Symbol.for('solid.RequestContext')] = requestScope;
});
const runInScope = <T>(fn: () => Promise<T>): Promise<T> =>
  requestScope.run(createRequestEvent(new Request('https://preview.orbit.test/')), fn);

function table(result: unknown) {
  const builder = {
    select: () => builder,
    eq: () => builder,
    in: () => builder,
    // The real builder chains delete()/update() → eq() → await.
    delete: () => builder,
    update: () => builder,
    maybeSingle: () => Promise.resolve({ data: result }),
    // get_my_status (0145) is the one RPC the status read makes.
    rpc: () => Promise.resolve({ data: null, error: null }),
  };
  return builder;
}

const claims: { data: { claims: Record<string, unknown> }; error: null } = {
  data: { claims: { sub: '33333333-3333-3333-3333-333333333333', exp: now + HOUR } },
  error: null,
};

beforeEach(() => {
  getClaims.mockReset().mockResolvedValue(claims);
  // Revoked server-side: local verification passes, getUser answers null.
  getUser.mockReset().mockResolvedValue({ data: { user: null } });
  from.mockReset().mockImplementation(() => table(null));
});

describe('the local/fresh split under a revoked session', () => {
  it('an everyday action still serves the caller (accepted up-to-1-hour window)', async () => {
    const status = await runInScope(() => getMyStatus());
    // The local gate passed; the status read ran under RLS.
    expect(getClaims).toHaveBeenCalled();
    expect(status).toEqual({
      emoji: null,
      label: null,
      clearAt: null,
      dnd: false,
      presets: [],
      recents: [],
      scheduled: null,
      workStart: null,
      workEnd: null,
      workdays: [1, 2, 3, 4, 5],
      agentNotices: true,
    });
  });

  it('a sensitive action (revokeApiToken) refuses the session at once', async () => {
    await expect(runInScope(() => revokeApiToken('tok-1'))).rejects.toThrowError('Sign in first');
    expect(from).not.toHaveBeenCalled();
  });

  it('a sensitive action (renameConnection) refuses the session at once', async () => {
    await expect(runInScope(() => renameConnection('tok-1', 'my agent'))).rejects.toThrowError(
      'Sign in first',
    );
    expect(from).not.toHaveBeenCalled();
  });

  it('a board retire (the deleteBoard entry) refuses the session at once', async () => {
    const boardId = '44444444-4444-4444-4444-444444444444';
    await expect(runInScope(() => deleteBoard(boardId))).rejects.toThrowError('Sign in first');
    expect(getUser).toHaveBeenCalled();
  });

  it('creating, deleting and reinstating a team refuse the session at once', async () => {
    const id = '55555555-5555-5555-5555-555555555555';
    // The team → workspace lookup is a plain read that runs first.
    from.mockImplementation(() => table({ workspace_id: id }));
    for (const action of [
      () => createTeam({ workspaceId: id, name: 'ops' }),
      () => deleteTeam(id),
      () => reinstateTeam(id),
    ]) {
      await expect(runInScope<unknown>(action)).rejects.toThrowError('Sign in first');
    }
    expect(from).not.toHaveBeenCalledWith('workspace_members');
  });

  it('the same sensitive actions serve a live session', async () => {
    getUser.mockResolvedValue({
      data: { user: { id: '33333333-3333-3333-3333-333333333333' } },
    });
    await expect(runInScope(() => revokeApiToken('tok-1'))).resolves.toBe(true);
    expect(from).toHaveBeenCalled();
  });
});
