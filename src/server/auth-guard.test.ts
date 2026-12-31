// The signed-out gate's contract: app routes redirect to sign-in with the
// encoded path+query as `next`, public routes and unknown paths pass
// through, and a session cookie lets everything through.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isSafeError } from '@solidjs/web';
import { describe, expect, it, vi } from 'vitest';

import { AuthRequiredError, isAuthRequired } from '../lib/auth-required';
import { authGuard, hasSessionCookie, routeAccess } from './auth-guard';

const session = vi.hoisted(() => ({ user: null as { id: string } | null, down: false }));
vi.mock('./supabase', () => ({ createSupabaseRequestClient: () => ({}) }));
vi.mock('../lib/require-user', () => ({
  requireFreshUser: () =>
    session.down ? Promise.reject(new Error('unreachable')) : Promise.resolve(session.user),
}));

const SESSION = 'sb-abcdefgh-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJ4In0';

async function run(path: string, init: { cookie?: string; method?: string; closed?: string } = {}) {
  const request = new Request(`https://orbit.test${path}`, {
    method: init.method ?? 'GET',
    headers: init.cookie ? { cookie: init.cookie } : {},
  });
  const downstream = new Response('page');
  const next = vi.fn(() => Promise.resolve(downstream));
  // The guard only reads event.request; the rest of the event is irrelevant.
  const event = {
    request,
    response: { headers: new Headers() },
    locals: { closedCountry: init.closed },
  } as unknown as Parameters<typeof authGuard>[0];
  const response = await authGuard(event, next);
  return { response, passed: response === downstream };
}

const APP_PATHS = [
  '/b/board-1',
  '/b/board-1?card=c1&tab=chat',
  '/w/ws-1/b/board-1?card=c1',
  '/w/ws-1/t/team-1',
  '/w/ws-1/p/person-1',
  '/open',
  '/s/AQBA',
  '/w/ws-1/people',
  '/w/ws-1',
  '/w/ws-1/settings',
  '/w/ws-1/tags',
  '/w/ws-1/tags/tag-1',
  '/t/team-1',
  '/p/person-1',
  '/u/user-1',
  '/home/agents/tok-1',
  '/home',
  '/home/profile',
  '/search',
  '/search?q=hello%20world&type=card',
];

const PUBLIC_PATHS = [
  '/',
  '/auth',
  '/auth?next=%2Fb%2F1',
  '/auth/confirm?code=abc',
  '/mcp/authorize?client_id=x&redirect_uri=http%3A%2F%2F127.0.0.1',
  '/docs/mcp',
  '/privacy',
  '/terms',
  '/contact',
  '/blog',
  '/blog/a-post',
  '/invite/tok_1',
  '/api/mcp',
  '/api/account/export',
  '/.well-known/oauth-authorization-server',
  '/playground',
  '/playground/tokens',
];

// Not routes the guard knows: they must render (404, assets, RPC) rather
// than bounce to sign-in.
const UNKNOWN_PATHS = [
  '/nope',
  '/boards',
  '/bx/1',
  '/profiles',
  '/_server',
  '/_shell',
  '/assets/index-abc123.js',
  '/favicon.ico',
  '/offline.html',
];

describe('authGuard — signed out', () => {
  it.each(APP_PATHS)('redirects %s to sign-in with an encoded next', async (path) => {
    const { response, passed } = await run(path);
    expect(passed).toBe(false);
    expect(response.status).toBe(302);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const location = response.headers.get('location')!;
    expect(location).toBe(`/auth?next=${encodeURIComponent(path)}`);
    expect(new URL(location, 'https://orbit.test').searchParams.get('next')).toBe(path);
  });

  it.each([...PUBLIC_PATHS, ...UNKNOWN_PATHS])('passes %s through', async (path) => {
    expect((await run(path)).passed).toBe(true);
  });

  it('lets non-GET requests through (server functions answer for themselves)', async () => {
    expect((await run('/b/board-1', { method: 'POST' })).passed).toBe(true);
  });

  it('does not count the PKCE code-verifier cookie as a session', async () => {
    const cookie = 'sb-abcdefgh-auth-token-code-verifier=xyz';
    expect((await run('/profile', { cookie })).passed).toBe(false);
  });

  it('does not count an emptied session cookie (sign-out clears the value)', async () => {
    expect((await run('/profile', { cookie: 'sb-abcdefgh-auth-token=' })).passed).toBe(false);
  });
});

describe('authGuard — signed in', () => {
  it.each([...APP_PATHS, ...PUBLIC_PATHS, ...UNKNOWN_PATHS])('passes %s through', async (path) => {
    expect((await run(path, { cookie: SESSION })).passed).toBe(true);
  });

  it('accepts a chunked session cookie', () => {
    expect(hasSessionCookie('theme=dark; sb-abcdefgh-auth-token.0=part1')).toBe(true);
  });
});

describe('authGuard — where Orbit is closed', () => {
  it('keeps the address, so the closed screen shows there', async () => {
    expect((await run('/b/board-1', { closed: 'DE' })).passed).toBe(true);
  });
});

describe('routeAccess covers every page route', () => {
  // Every file under src/routes that becomes a URL must be classified on
  // purpose — a new route falling into "unknown" would silently skip the
  // gate. Dynamic segments get a sample value; the 404 catch-all is the
  // one deliberate "unknown".
  const routesDir = fileURLToPath(new URL('../routes', import.meta.url));
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(full);
    }
  };
  walk(routesDir);

  const routePaths = files
    .map((file) => relative(routesDir, file).replace(/\.tsx?$/, ''))
    // Route-local modules (playground components, fixtures, guards) live
    // beside the routes but only directories' index/page files are routes;
    // the playground is gated as a whole by its prefix either way.
    .filter((file) => !file.startsWith('playground/') || file === 'playground/index')
    .filter((file) => file !== '[...404]')
    .map((file) =>
      `/${file}`
        .replace(/^\/well-known\//, '/.well-known/')
        .replace(/\/index$/, '')
        .replace(/\[\.\.\.\w+\]/g, 'x/y')
        .replace(/\[\w+\]/g, 'id1'),
    )
    .map((path) => path || '/');

  it('found the route tree', () => {
    expect(routePaths).toContain('/b/id1');
    expect(routePaths.length).toBeGreaterThan(15);
  });

  it.each(routePaths)('%s is classified as app or public', (path) => {
    expect(routeAccess(path)).not.toBe('unknown');
  });
});

describe('AuthRequiredError', () => {
  it('survives production sanitization and is recognisable after the RPC trip', () => {
    const error = new AuthRequiredError();
    expect(isSafeError(error)).toBe(true);
    expect(isAuthRequired(error)).toBe(true);
    // What the client may receive: a plain object with only the message.
    expect(isAuthRequired({ message: error.message })).toBe(true);
    expect(isAuthRequired({ code: 'AUTH_REQUIRED' })).toBe(true);
  });

  it('does not match other failures (offline, outages)', () => {
    expect(isAuthRequired(new TypeError('Failed to fetch'))).toBe(false);
    expect(isAuthRequired({ message: 'Internal Server Error' })).toBe(false);
    expect(isAuthRequired('Sign in first')).toBe(false);
    expect(isAuthRequired(null)).toBe(false);
  });
});

describe('authGuard — /auth with a session cookie', () => {
  it('sends a signed-in visitor on, to Home or where they were going', async () => {
    session.user = { id: 'me' };
    const bare = await run('/auth', { cookie: SESSION });
    expect(bare.response.headers.get('location')).toBe('/open');
    const deep = await run('/auth?next=%2Fb%2F1', { cookie: SESSION });
    expect(deep.response.headers.get('location')).toBe('/b/1');
    expect(deep.response.headers.get('cache-control')).toContain('no-store');
  });

  it('shows the page on a dead or unverifiable session, and on a failure', async () => {
    session.user = null;
    expect((await run('/auth?next=%2Fb%2F1', { cookie: SESSION })).passed).toBe(true);
    session.down = true;
    expect((await run('/auth', { cookie: SESSION })).passed).toBe(true);
    session.down = false;
    session.user = { id: 'me' };
    expect((await run('/auth?error=link', { cookie: SESSION })).passed).toBe(true);
  });
});
