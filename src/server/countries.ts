// Orbit is open in three countries (ADR-0044). They are in the code, so nothing
// outside can close them. For everyone else the PostHog flag `open-in-country`
// is asked with the country, and can open one without a release. No answer means
// closed. A request without a country (local, CI) is let in.
import type { StartMiddleware } from '@solidjs/vite-plugin';
import { parseCookie } from 'cookie';
import { env } from 'virtual:solid-env/server';

import { posthogEvaluateFlags } from '../lib/flags/provider';
import { CLOSED_HEADER } from '../lib/closed-country';
import { functionName } from '../lib/function-name';
import { opensAnywhere } from '../lib/nav/addresses';
import { routeNameOf } from '../lib/route-name';
import { playgroundEnabled } from '../routes/playground/guard';
import { routeAccess } from './auth-guard';
import { sendEvents } from './events';

const OPEN_COUNTRIES = ['IN', 'US', 'GB'];
const FLAG = 'open-in-country';
const KEEP_MS = 5 * 60_000;
const MAX_WAIT_MS = 1_000;
/** Programs that only look: counting them would hide the people. */
const ROBOT = /bot|crawl|spider|preview|monitor|curl|wget|python|headless/i;

const answers = new Map<string, { open: boolean; until: number }>();

export async function isOpenIn(country: string | null, now = Date.now()): Promise<boolean> {
  if (country === null || OPEN_COUNTRIES.includes(country)) return true;
  // Cloudflare's codes for unknown and for Tor.
  if (!/^[A-Z]{2}$/.test(country) || country === 'XX') return false;
  const known = answers.get(country);
  if (known && known.until > now) return known.open;
  const open = await ask(country).catch(() => known?.open ?? false);
  answers.set(country, { open, until: now + KEEP_MS });
  return open;
}

async function ask(country: string): Promise<boolean> {
  const { POSTHOG_HOST: host, POSTHOG_KEY: token } = env;
  if (!host || !token) return false;
  const flags = await posthogEvaluateFlags({
    host,
    token,
    distinctId: `country-${country}`,
    workspaceId: null,
    properties: { country },
    timeoutMs: MAX_WAIT_MS,
  });
  return flags[FLAG]?.enabled === true;
}

/** What still answers there, for somebody who was signed in already: signing out,
 *  and taking the data or the account away. Everything else is refused, a new function too. */
const STILL_ANSWERS = new Set([
  'readMe',
  'readFlagSnapshot',
  'signOut',
  'endServerSession',
  'removePushSubscription',
  'deleteAccount',
  'touch',
]);

const PRETEND = 'ob_country';

/** On preview `?country=DE` shows how it is there, for an hour or until
 *  `?country=IN`. Nobody gets in with it: see `countryGate`. */
function pretended(event: Parameters<StartMiddleware>[0], url: URL): string | null {
  if (!playgroundEnabled()) return null;
  const asked = url.searchParams.get('country');
  if (asked && /^[A-Z]{2}$/.test(asked)) {
    event.response.headers.append(
      'Set-Cookie',
      `${PRETEND}=${asked}; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax`,
    );
    return asked;
  }
  return parseCookie(event.request.headers.get('cookie') ?? '')[PRETEND] ?? null;
}

/** Runs before anything else reads the request (ADR-0046). The address stays:
 *  App.tsx draws the closed screen in place of whatever page it names, and the
 *  calls that page would make are refused here. */
export const countryGate: StartMiddleware = async (event, next) => {
  const { request } = event;
  const url = new URL(request.url);
  const real = request.headers.get('cf-ipcountry');
  let country = real;
  if (await isOpenIn(real)) {
    country = pretended(event, url);
    if (await isOpenIn(country)) return next();
  }
  event.locals.closedCountry = country;
  const { pathname } = url;
  if (pathname.startsWith('/_server')) {
    if (STILL_ANSWERS.has(functionName(pathname))) return next();
    return new Response(null, {
      status: 403,
      headers: { [CLOSED_HEADER]: '1', 'Cache-Control': 'private, no-store' },
    });
  }
  // A sign-in link from an email or from Google: nobody signs in there.
  if (pathname.startsWith('/auth/')) {
    return new Response(null, {
      status: 302,
      headers: { Location: '/', 'Cache-Control': 'private, no-store' },
    });
  }
  event.response.headers.set('Cache-Control', 'private, no-store');
  const isPage =
    (request.method === 'GET' || request.method === 'HEAD') && routeAccess(pathname) !== 'unknown';
  const works = opensAnywhere(pathname) || /^\/(api|\.well-known)\//.test(pathname);
  if (isPage && !works && !ROBOT.test(request.headers.get('user-agent') ?? 'bot')) {
    sendEvents([
      { event: 'country_blocked', properties: { country, route: routeNameOf(pathname) } },
    ]);
  }
  return next();
};
