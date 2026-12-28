// The first-party PostHog proxy (docs/runbooks/posthog.md): the browser SDK points
// at OUR origin, and this leg forwards ONLY the SDK's known endpoint
// families to PostHog — a same-domain path beats the ad-blocker blocklists
// that match *.posthog.com.
//
// Two hard constraints:
//  * Session safety — the browser sends this request with the app's own
//    cookies (the Supabase session JWT among them) and auth headers.
//    NOTHING from those reaches upstream: only Content-Type (the SDK
//    needs it for JSON bodies; replay uploads differ), the User-Agent and
//    the caller's address. PostHog tells visitors without an id apart by
//    those two, so without them everyone was one visitor; it uses them to
//    count and drops the address (project setting). The
//    response is returned as-is but with any upstream Set-Cookie stripped —
//    PostHog must never be able to write cookies on our origin either.
//  * Not a generic relay — an unmatched path under /ingest is a 404, not a
//    forward. The lists below are the SDK's endpoint surface (posthog-js
//    appends these to its api_host): event ingest, batch, decide, client
//    flag evaluation, session-replay and the v1 ingest API, surveys, plus
//    the loader assets (/static/*) and the array.js remote config
//    (/array/<token>/config) it fetches at init.
import type { StartMiddleware } from '@solidjs/vite-plugin';
import { env } from 'virtual:solid-env/server';

const POSTHOG_UPSTREAM = env.POSTHOG_HOST ?? 'https://us.i.posthog.com';

const PROXIED_ENDPOINTS = [
  'e', // event capture (incl. $exception)
  'batch',
  'decide',
  'flags', // client-side flag evaluation (?v=2)
  's', // session recording uploads and replays
  'i/v0', // the v1 ingest API
  'surveys',
  'trackers',
] as const;

// Loader assets and the array.js config probe. posthog-js requests these
// under the api_host prefix too (/ingest/static/..., /ingest/array/...), so
// they must match on the REST path — a bare /static/ check on the full
// pathname never fires for real traffic (#318) and lets the app's own 404
// eat the SDK's script loads.
const ASSET_PREFIXES = ['static', 'array'] as const;

/** Allowed headers forwarded upstream — everything else is dropped. */
const FORWARDED_HEADERS = ['content-type', 'user-agent'] as const;

// Best-effort per-IP rate limit. Worker isolates don't share memory, so
// this caps per-isolate abuse, not a global ceiling — Cloudflare's own
// DDoS layer remains the real backstop. A recorded visit uploads every few
// seconds and an office shares one address, so this is well above both.
const RATE_LIMIT_REQUESTS = 600;
const RATE_LIMIT_WINDOW_MS = 60_000;
let rateWindowStart = 0;
const rateCounts = new Map<string, number>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  if (now - rateWindowStart >= RATE_LIMIT_WINDOW_MS) {
    rateWindowStart = now;
    rateCounts.clear();
  }
  const count = (rateCounts.get(ip) ?? 0) + 1;
  rateCounts.set(ip, count);
  return count > RATE_LIMIT_REQUESTS;
}

export function proxiedPosthogPath(pathname: string): string | null {
  if (!pathname.startsWith('/ingest')) return null;
  const rest = pathname.slice('/ingest'.length);
  if (!rest.startsWith('/')) return null; // '/ingest' itself is not an endpoint
  for (const endpoint of PROXIED_ENDPOINTS) {
    if (rest === `/${endpoint}` || rest.startsWith(`/${endpoint}/`)) return rest;
  }
  for (const prefix of ASSET_PREFIXES) {
    if (rest.startsWith(`/${prefix}/`)) return rest;
  }
  return null;
}

// PostHog Cloud serves the loader assets and the array.js remote config
// from a dedicated assets host (us-assets.i.posthog.com), while everything
// else goes to the ingestion host — the split PostHog's own proxy guide
// (docs/advanced/proxy/cloudflare) encodes. Derive it from POSTHOG_HOST;
// a non-PostHog-Cloud host (self-hosted) serves both from itself.
const upstreamHost = new URL(POSTHOG_UPSTREAM).host;

function assetHostOf(host: string): string {
  const cloud = /^([a-z]+)\.i\.posthog\.com$/.exec(host);
  return cloud ? `${cloud[1]}-assets.i.posthog.com` : host;
}

const ASSET_UPSTREAM_HOST = assetHostOf(upstreamHost);

function upstreamOrigin(path: string): string {
  const isAsset = ASSET_PREFIXES.some((prefix) => path.startsWith(`/${prefix}/`));
  return `https://${isAsset ? ASSET_UPSTREAM_HOST : upstreamHost}`;
}

export const posthogProxy: StartMiddleware = async (event, next) => {
  const url = new URL(event.request.url);
  const upstreamPath = proxiedPosthogPath(url.pathname);
  if (!upstreamPath) return next();

  const ip = event.request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (rateLimited(ip)) return new Response('Too Many Requests', { status: 429 });

  const target = new URL(upstreamPath + url.search, upstreamOrigin(upstreamPath));
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = event.request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (ip !== 'unknown') headers.set('x-forwarded-for', ip);
  const response = await fetch(
    new Request(target, {
      method: event.request.method,
      headers,
      body:
        event.request.method === 'GET' || event.request.method === 'HEAD'
          ? undefined
          : event.request.body,
      // Undici/workerd refetch semantics: a GET with no body streams fine;
      // duplicating is safe for replayed bodies.
      duplex: 'half',
    } as RequestInit),
  );

  // Strip upstream Set-Cookie: PostHog never writes cookies on our origin.
  const clean = new Headers(response.headers);
  clean.delete('set-cookie');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: clean,
  });
};
