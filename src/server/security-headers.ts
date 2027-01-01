// Security response headers for everything the Worker serves (the asset
// layer never reaches this code — public/_headers carries the baseline for
// static files). The standard, with the reason for every value and the CSP
// rollout plan, is docs/standards/security.md.
//
// Two tiers:
//  * BASELINE (every response): HSTS, nosniff, Referrer-Policy. Harmless on
//    JSON, and HSTS must ride every response to be honored reliably.
//  * DOCUMENT (pages): the framing guards, Permissions-Policy, the enforced
//    minimal CSP and the full report-only CSP. Skipped on the JSON surfaces
//    (API routes, /.well-known, the PostHog proxy) — they render nothing.
//
// Headers go on `event.response` BEFORE next(): the framework merges that
// head into whatever Response the chain returns (page, server function, or
// a middleware's own), and a streamed page's head is sent before next()
// would resolve — writing after it is too late.
import type { StartMiddleware } from '@solidjs/vite-plugin';
import { env } from 'virtual:solid-env/server';

import { NO_FLASH_SCRIPT } from '../lib/no-flash-script';

export const BASELINE_HEADERS = {
  // Two years, subdomains included. No `preload`: preload is a one-way door
  // (removal from the browser lists takes months) and needs the apex domain's
  // commitment, not this app's — and .dev is already HSTS-preloaded at the
  // TLD, so it would buy nothing today.
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
} as const;

// Features Orbit never uses, switched off for the page and every frame it
// embeds. Not listed, so left at their defaults: publickey-credentials-*
// (passkeys), clipboard-write (copy buttons), fullscreen (video embeds).
// Notifications and push are not Permissions-Policy features at all.
const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=()';

// Enforced now. frame-ancestors is ignored in a report-only policy, so the
// clickjacking guard (the one-click "Allow" on /mcp/authorize) has to be
// enforced; base-uri and object-src cannot break anything the app does.
export const ENFORCED_CSP = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'";

// Where violation reports of the report-only policy land (card #219): a
// public POST route (src/routes/api/csp-report.ts) that logs one
// allow-listed line per violation to Workers Logs. Both channels name
// it: `report-uri` is the legacy one Firefox/Safari still POST to, and
// `report-to` needs the Reporting-Endpoints header the middleware sets
// next to the policy — without it browsers drop `report-to` entirely.
export const CSP_REPORT_PATH = '/api/csp-report';
const CSP_REPORT_TO_NAME = 'csp';

// Paths that only ever answer JSON/redirects (or proxy someone else's
// bytes). They get the baseline, never the document headers or a nonce.
const NON_DOCUMENT_PREFIXES = ['/api/', '/.well-known/', '/ingest/', '/static/'] as const;

export function isDocumentPath(pathname: string): boolean {
  return !NON_DOCUMENT_PREFIXES.some(
    (prefix) => pathname.startsWith(prefix) || pathname === prefix.slice(0, -1),
  );
}

// Markdown video embeds (src/lib/markdown.ts VIDEO_HOSTS) render these.
const FRAME_HOSTS = ['https://www.youtube.com', 'https://player.vimeo.com'] as const;

// Sign-in posts to our own server action, which redirects to Supabase Auth
// and on to the provider; browsers check form-action along that redirect
// chain, so every hop is listed (src/server/auth-provider.ts).
const OAUTH_PROVIDER_HOSTS = ['https://accounts.google.com', 'https://github.com'] as const;

/** The Supabase origin plus its realtime websocket twin. */
function supabaseOrigins(): { https: string; wss: string } | null {
  try {
    const url = new URL(env.SUPABASE_URL);
    const wss = new URL(url.origin);
    wss.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
    return { https: url.origin, wss: wss.origin };
  } catch {
    return null;
  }
}

/** The full policy, shipped report-only until preview runs clean. */
export function reportOnlyCsp(nonce: string, scriptHashes: readonly string[]): string {
  const supabase = supabaseOrigins();
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // The nonce covers the framework's inline hydration/streaming scripts
    // and the client entry; the hash covers the static pre-paint theme
    // script in Document.tsx.
    'script-src': ["'self'", `'nonce-${nonce}'`, ...scriptHashes.map((h) => `'${h}'`)],
    // Inline style attributes are everywhere (Solid style props, markdown
    // embeds) — a nonce can't cover attributes, and listing one would void
    // 'unsafe-inline' for them.
    'style-src': ["'self'", "'unsafe-inline'"],
    // Markdown images are arbitrary https URLs; avatars come from Supabase
    // storage and the OAuth providers' image hosts.
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    // Files people add play from Supabase storage.
    'media-src': ["'self'", 'blob:', ...(supabase ? [supabase.https] : [])],
    'font-src': ["'self'"],
    // PostHog goes through the same-origin /ingest proxy; Supabase REST,
    // auth, storage uploads and realtime are the only cross-origin calls.
    'connect-src': ["'self'", ...(supabase ? [supabase.https, supabase.wss] : [])],
    // A PDF people add opens in a frame of its own.
    'frame-src': ['blob:', ...(supabase ? [supabase.https] : []), ...FRAME_HOSTS],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'form-action': ["'self'", ...(supabase ? [supabase.https] : []), ...OAUTH_PROVIDER_HOSTS],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
    // Both reporting channels point at the same sink (card #219);
    // Chrome may deliver on both, so a violation can log twice.
    'report-uri': [CSP_REPORT_PATH],
    'report-to': [CSP_REPORT_TO_NAME],
  };
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');
}

let noFlashHash: Promise<string> | undefined;

/** sha256 of the inline theme script, as a CSP hash source (no quotes). */
export function noFlashScriptHash(): Promise<string> {
  noFlashHash ??= crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(NO_FLASH_SCRIPT))
    .then((buf) => `sha256-${btoa(String.fromCharCode(...new Uint8Array(buf)))}`);
  return noFlashHash;
}

function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

export const securityHeaders: StartMiddleware = async (event, next) => {
  const headers = event.response.headers;
  for (const [name, value] of Object.entries(BASELINE_HEADERS)) headers.set(name, value);

  if (isDocumentPath(new URL(event.request.url).pathname)) {
    const nonce = createNonce();
    // Script-only: styles stay on 'unsafe-inline' (see style-src above).
    event.nonce = { script: nonce, style: false };
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Permissions-Policy', PERMISSIONS_POLICY);
    headers.set('Content-Security-Policy', ENFORCED_CSP);
    headers.set(
      'Content-Security-Policy-Report-Only',
      reportOnlyCsp(nonce, [await noFlashScriptHash()]),
    );
    // Declares the endpoint `report-to` names (card #219); browsers
    // ignore report-to when this header is absent.
    headers.set('Reporting-Endpoints', `${CSP_REPORT_TO_NAME}="${CSP_REPORT_PATH}"`);
  }
  return next();
};
