# Security headers

**Type:** Standard
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-01
**Describes:** current
**Purpose:** Which security headers Orbit sends, their exact values, why, and how the full CSP moves from report-only to enforced.

## Where the headers come from

Two layers serve Orbit, and each needs its own copy (the split is
explained at the top of `public/_headers` and `src/middleware.ts`):

- **The Worker** renders every page and API route. The middleware
  `src/server/security-headers.ts` is first in the chain in
  `src/middleware.ts`, and it writes the headers onto `event.response`
  before `next()`. Tests: `src/server/security-headers.test.ts`.
- **The asset layer** serves static files (JS, CSS, fonts, icons, `sw.js`,
  `offline.html`) without running the Worker. The `/*` block in
  `public/_headers` gives them the baseline.

## Baseline: every response

| Header                      | Value                                 | Why                                                                                                                                                                                                                                        |
| --------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` | Two years of HTTPS-only. No `preload`: it is a one-way door (leaving the browser lists takes months), it commits the apex domain, not just this app, and `.dev` is already HSTS-preloaded at the TLD level, so today it would add nothing. |
| `X-Content-Type-Options`    | `nosniff`                             | Stops browsers from sniffing a response into a different type, for example user-uploaded content run as script.                                                                                                                            |
| `Referrer-Policy`           | `strict-origin-when-cross-origin`     | Sends only the origin to other sites, so board and workspace ids in paths never leak to embeds or link targets. `Avatar.tsx` still sets `no-referrer` per image for Google's image host.                                                   |

## Documents: pages only

The Worker skips these on `/api/*`, `/.well-known/*`, `/ingest/*` and
`/static/*`. Those paths return JSON, redirects or proxied bytes, and render
nothing a browser could frame. `public/_headers` also sets
`X-Frame-Options` for static files.

| Header                                | Value                                                          | Why                                                                                                                                                                                                                                                   |
| ------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `X-Frame-Options`                     | `DENY`                                                         | Clickjacking guard for browsers that ignore `frame-ancestors`. The page at risk is `/mcp/authorize`: one click on "Allow" mints an agent token.                                                                                                       |
| `Content-Security-Policy`             | `frame-ancestors 'none'; base-uri 'self'; object-src 'none'`   | The enforced minimum. Browsers ignore `frame-ancestors` in a report-only policy, so it has to be enforced. `base-uri` and `object-src` cannot break anything the app does.                                                                            |
| `Permissions-Policy`                  | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` | Turns off features Orbit never uses, for the page and every frame it embeds. Passkeys (`publickey-credentials-*`), `clipboard-write` and `fullscreen` (video embeds) keep their defaults. Notifications and push are not Permissions-Policy features. |
| `Content-Security-Policy-Report-Only` | the full policy below                                          | The real XSS backstop for markdown rendered through `innerHTML` (DOMPurify in `src/lib/markdown.ts`). It stays report-only until preview runs clean.                                                                                                  |

### The full policy (report-only)

Built per request by `reportOnlyCsp()` in `src/server/security-headers.ts`:

| Directive         | Sources                                                                | From                                                                                                                                                                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `default-src`     | `'self'`                                                               |                                                                                                                                                                                                                                                                                                              |
| `script-src`      | `'self' 'nonce-<per request>' 'sha256-<theme script>'`                 | The middleware sets `event.nonce = { script, style: false }`, which the framework puts on its hydration and streaming scripts and on the client entry. The hash covers the static pre-paint script in `src/lib/no-flash-script.ts`, computed from those exact bytes, so editing the script updates the hash. |
| `style-src`       | `'self' 'unsafe-inline'`                                               | Inline `style` attributes are everywhere: Solid style props, markdown images and embeds. A nonce can't cover attributes, and listing one would switch off `'unsafe-inline'`.                                                                                                                                 |
| `img-src`         | `'self' data: blob: https:`                                            | Markdown images can be any https URL. Avatars come from Supabase storage and the OAuth providers' image hosts.                                                                                                                                                                                               |
| `font-src`        | `'self'`                                                               | Inter is self-hosted (`/fonts/`).                                                                                                                                                                                                                                                                            |
| `connect-src`     | `'self' <SUPABASE_URL> wss://<supabase host>`                          | PostHog goes through the same-origin `/ingest` proxy. Supabase REST, auth, storage and realtime (over wss) are the only cross-origin calls. Taken from the `SUPABASE_URL` server env at request time.                                                                                                        |
| `frame-src`       | `https://www.youtube.com https://player.vimeo.com`                     | The video embeds `src/lib/markdown.ts` generates.                                                                                                                                                                                                                                                            |
| `worker-src`      | `'self'`                                                               | `/sw.js`.                                                                                                                                                                                                                                                                                                    |
| `manifest-src`    | `'self'`                                                               | `/manifest.webmanifest`.                                                                                                                                                                                                                                                                                     |
| `form-action`     | `'self' <SUPABASE_URL> https://accounts.google.com https://github.com` | Sign-in posts to our server action, which redirects to Supabase Auth and then to the provider. Browsers check `form-action` at every redirect (`src/server/auth-provider.ts`). `/mcp/authorize` navigates with `location.href`, which `form-action` doesn't govern.                                          |
| `frame-ancestors` | `'none'`                                                               | Also enforced (above).                                                                                                                                                                                                                                                                                       |
| `base-uri`        | `'self'`                                                               | Also enforced.                                                                                                                                                                                                                                                                                               |
| `object-src`      | `'none'`                                                               | Also enforced.                                                                                                                                                                                                                                                                                               |

## CSP rollout plan

1. **Report-only on preview** (now). The policy has no `report-uri` yet,
   so violations show only in the browser console. Walk the app on
   preview with DevTools open: sign-in (Google and GitHub), a board with
   markdown images and video embeds, avatar upload, realtime presence,
   push opt-in, `/mcp/authorize`.
2. **Fix the violations**, either in the policy or in the code that
   caused them. Each fix changes `reportOnlyCsp()` and its test together.
3. **Enforce** in a follow-up. Move the full policy into
   `Content-Security-Policy`, delete the minimal one, then watch preview
   before promoting it. If preview turns up rare paths, add a reporting
   endpoint first.

Changing any header means updating the middleware, its test, and this
document in the same PR.

## Database write contract

Notifications are written by database functions only (`0113`, card
#223): `authenticated` and `anon` hold no `INSERT` on the table.
Every writer is `SECURITY DEFINER` with a fixed `search_path`, pins the actor to
`auth.uid()`, and derives the recipients, the click target and the
excerpt from the row that caused the note — a comment, a board
message, a card description, the card's assignees, an access ask, an
access grant. What each writer may deliver, and the tests that pin it,
are listed in
[notifications-and-push.md](../product/features/notifications-and-push.md).
