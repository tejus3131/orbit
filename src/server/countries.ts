// Orbit is open in three countries (ADR-0044). They are in the code, so nothing
// outside can close them. For everyone else the PostHog flag `open-in-country`
// is asked with the country, and can open one without a release. No answer means
// closed. A request without a country (local, CI) is let in.
import type { StartMiddleware } from '@solidjs/vite-plugin';
import { env } from 'virtual:solid-env/server';

import { posthogEvaluateFlags } from '../lib/flags/provider';
import { opensAnywhere, UNAVAILABLE } from '../lib/nav/addresses';
import { routeNameOf } from '../lib/route-name';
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

export const countryGate: StartMiddleware = async (event, next) => {
  const { request } = event;
  const country = request.headers.get('cf-ipcountry');
  if (await isOpenIn(country)) return next();
  event.locals.closedCountry = country;
  const { pathname } = new URL(request.url);
  const isPage =
    (request.method === 'GET' || request.method === 'HEAD') && routeAccess(pathname) !== 'unknown';
  if (!isPage || opensAnywhere(pathname)) return next();
  if (!ROBOT.test(request.headers.get('user-agent') ?? 'bot')) {
    sendEvents([
      { event: 'country_blocked', properties: { country, route: routeNameOf(pathname) } },
    ]);
  }
  return new Response(null, {
    status: 302,
    headers: { Location: UNAVAILABLE, 'Cache-Control': 'private, no-store' },
  });
};
