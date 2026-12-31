# Add a route or a panel

**Type:** Guide
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-08
**Describes:** current
**Purpose:** How to add a page or a side panel today: file routes, data wiring, sign-in handling, the service worker's route lists, crawler rules, and the panel conventions on the board page.

Read first: [L5 views](../architecture/layers/l5-views.md), [ui-data.md](../architecture/ui-data.md),
[design-system.md](../standards/design-system.md) (`--orb-*` tokens, never
hard-coded values), and [solid-2.md](./solid-2.md). Pattern-matching from
React or Solid 1.x is the most common source of bugs in this repo.

---

## 1. The file

Routes are file-based. `src/router.ts` builds the router from
`fileRoutes(pageRoutes)` (`virtual:file-routes`) with
`preloadLinks: intentPreload()`, so hovering or focusing a link warms its
code.

| You want                   | Create                                        | Example                                 |
| -------------------------- | --------------------------------------------- | --------------------------------------- |
| a page                     | `src/routes/<name>.tsx`                       | `src/routes/search.tsx`                 |
| a param page               | `src/routes/<seg>/[param].tsx`                | `src/routes/b/[boardId].tsx`            |
| a nested workspace page    | `src/routes/w/[workspaceId]/<name>.tsx`       | `src/routes/w/[workspaceId]/people.tsx` |
| an API endpoint (GET/POST) | `src/routes/api/<name>.ts` exporting handlers | `src/routes/api/account/export.ts`      |
| a catch-all                | `[...name].tsx`                               | `src/routes/[...404].tsx`               |

The default export is the page component, typed with
`RouteProps<'/b/:boardId'>` (`@solidjs/router`). Read params as
`props.params.boardId` inside JSX or memos, never destructured (Solid
rule 1). Build links with the typed `paths` helper from `src/router.ts`
(`paths['sign-in']()` in `src/App.tsx`).

API routes are served by `createAPIHandler(routes)` in
`src/middleware.ts`, before the page render.

**Size rule:** L5 caps a route at 300 lines (`scripts/check-file-sizes.mjs`).
Put panels and sections in `src/components/<area>/`, not in the route file.

**Addresses:** signed-in addresses are built and forwarded in
`src/lib/nav/addresses.ts` ([ADR-0036](../decisions/0036-navigation-and-app-frame.md)).
Add a builder there, and a forward if the page moves, so old links still land.

## 2. The shell around you

`src/App.tsx` wraps every route in a `<Router>` with:

- for app paths, the frame (`src/components/frame/Frame.tsx`): left pane,
  top bar, middle and right panel; it never remounts between pages. Public
  pages get `PublicHeader` instead
- `NotificationFeed`/`PushSetup` (signed in only), `SwUpdateChip`,
  `ConnectionBanner`, `InstallCard`
- `<EntityContext value={entities}>`, so `useEntities()` works in any
  route
- **one** `<Loading>` around `props.children`

There are **no ad-hoc `<Errored>` boundaries** — there is one architecture
(card #118), three tiers deep, and a page plugs into it rather than
rolling its own:

1. **Per panel** — `PanelBoundary` (`src/components/PanelBoundary.tsx`)
   around every independent region (tier 1). A failure collapses that
   panel to a compact inline face ("Couldn't load chat · Retry ·
   Details"); everything else stays interactive. Retry re-mounts the
   panel, and one sanitized `$exception` telemetry event fires per catch, carrying
   the same error ID the Details row shows.
2. **Route** — `RouteBoundary` (`src/components/RouteBoundary.tsx`)
   sits inside the app shell around the route outlet (App.tsx wires it
   once; routes never mount it). A failure the panels didn't catch
   renders the branded status page with Retry / Go back / Copy error ID,
   the nav header above stays.
3. **App** — the #119 `<Errored>` in `src/App.tsx` is the last resort
   (app chrome: flags, feeds, banners) and renders the matching status
   page with Reload.

Wrapping rules: pass the panel's stable `name` and the route's stable
`route` ("board", "search", "app", …) — they are the telemetry
properties and the `?fault=` keys, so they are never a raw path with
ids in it. Catalogue causes keep their honest faces (`NOT_FOUND` hides
Retry; a 401/403/404/429 picks its status page), and `AuthRequired`
never renders — the boundary redirects to sign-in (`next` brings the
person back). In dev and in the Playwright build, `?fault=<panel>` makes
that one panel throw on its next settle, so a test can prove the others
stay interactive; the seam is statically off in deployed builds.

Inside the frame a page renders `<Page>` (`src/components/frame/Page.tsx`),
which is the `<main>` and its scroll area. Any other scroller that should
come back on back or refresh declares `data-scroll-area="name"` (and
`data-scroll-item` on its rows). Never call the History API; the navigation
module owns it. A screen adds palette commands and keys with
`provideCommands` (`src/lib/commands/registry.ts`) and reports what can be
undone with `showToast` (`src/lib/toasts.ts`).

To wire a new page: wrap its main region (and each panel) in
`<PanelBoundary name="…" route="…">`. Don't add a second
route- or app-level boundary — those two exist exactly once.

## 3. Signed-out visitors

**Classify the route in the auth guard.** `src/server/auth-guard.ts`
(#105) runs in the middleware chain (`src/middleware.ts`). Every path is
one of:

- **app** (`isAppPath` in `src/lib/nav/addresses.ts`): a signed-out
  `GET`/`HEAD` gets a 302 to `signInHref(path + query)`, which comes back
  after sign-in.
- **public** (`PUBLIC_EXACT` / `PUBLIC_PREFIXES`: `/`, `/auth`,
  `/contact`, `/mcp/authorize`, `/auth/`, `/docs/`, `/legal/`,
  `/invite/`, `/api/`, `/.well-known/`, `/playground`): always passes.
  These pages handle the signed-out case themselves.
- **unknown**: passes through. `src/server/auth-guard.test.ts` walks
  `src/routes` and **fails if a page route is unknown**, so a new route
  has to be added to one list on purpose.

Things the guard doesn't do:

- It checks **cookie presence only** (no network), except on `/auth`,
  where it verifies the session before sending a signed-in visitor on. An expired or revoked
  session passes the guard, and your server fn then throws
  `AuthRequiredError` (`src/lib/auth-required.ts`, thrown by
  `requireUser` in `src/lib/boards/helpers.ts`). Client code can recognise it
  with `isAuthRequired(err)`.
- Public pages that need a session for part of the page (the consent
  page) render their own sign-in link with
  **`signInHref(location.pathname + location.search)`**
  (`src/lib/next-path.ts`, reference: `src/routes/mcp/authorize.tsx`,
  #111). `safeNext` accepts same-origin paths up to **2,048** characters,
  and the cookie-encoded form up to 3,072. Never build `?next=` by hand.

## 4. Data: read, keep live, paint from cache

The pattern every live page uses (`search.tsx`, the board route):

1. **Reads** are server fns (`query(...)` or `'use server'` functions in
   `src/lib/*.ts`) running under the caller's JWT. Never fetch from a
   component. L5 forbids it, and the existing exceptions are listed debt
   (audit A-37).
2. **Live:** the rt v2 transport's topics (`board:`, `workspace:`,
   `user:`) through a source module such as `lib/workspaces/rt-detail.ts`
   (the server render reads one seed value, `src/lib/boards/seed.ts`). See
   [add-a-realtime-event.md](./add-a-realtime-event.md).
3. **Writes:** go through a sync engine (`createEngine` /
   `createBoardEngine` in `src/lib/sync/`) and an op registry. See
   [add-a-mutation-or-mcp-op.md](./add-a-mutation-or-mcp-op.md).
4. **Warm open:** wrap the stream with
   `cachedStream('<key>', () => source(key), '<perf-mark>')` from
   `src/lib/cache.ts`. The cached value paints immediately and the live
   source revalidates behind it. Wrap the first value with
   `perfFirstValue(..., '<route>-open')` (`src/lib/perf.ts`) so the open
   time shows up in `?perf=1` and telemetry. Budgets are in
   [performance-rules.md](../standards/performance-rules.md).
5. **Names** come from `useEntities()` selectors, not props-threaded
   slices (ui-data.md rule 1).

## 5. Register the route with the service worker

There are **two copies** of the app-route allowlist, and they must
match:

- `src/sw.ts`: `APP_ROUTE_PREFIXES` / `APP_ROUTE_EXACT`. Offline,
  navigations to these routes fall back to the cached app shell.
  Anything else gets `offline.html`.
- `src/lib/sw-update.ts`: same names. Client-side navigations to these
  routes trigger `registration.update()`.

The prefixes must equal `APP_PATH_PREFIXES` in `src/lib/nav/addresses.ts`
(a test compares the three); `'/'` stays for installed copies. An authed
page that should open offline needs adding to all three.
`src/sw.ts`'s navigation handler also has a never-shell list
(`/auth`, `/auth`, `/invite`, `/api/`, `/mcp`, `/connection`, `/docs`,
`/playground`, `/legal`, `/contact`, `/.well-known`). Add public or
protocol routes there.

## 6. Crawlers and SEO

- **App (authed) routes:** covered by `isAppPath`; `src/middleware.ts`
  adds `X-Robots-Tag: noindex, nofollow`, so board and workspace titles
  don't leak into search results.
- **Public routes:** mount `<SeoHead title description path />` from
  `src/lib/seo.tsx` (see `src/routes/docs/mcp.tsx`) and add the URL to
  `public/sitemap.xml` (static, no `lastmod` — audit A-60). Copy follows
  [brand-guidelines.md](../product/brand-guidelines.md) and
  [content-and-discovery-guidelines.md](../product/content-and-discovery-guidelines.md).
- **Security headers** (`src/server/security-headers.ts`, #107; the
  standard is `docs/standards/security.md`): every page gets HSTS,
  framing guards, Permissions-Policy, an enforced minimal CSP, and a
  full report-only CSP. A page that loads a new third-party origin (a
  script, frame, image host, or `connect-src`) needs that origin added
  there, or it will appear in CSP reports and break once the full policy
  is enforced.
- On Preview, Cloudflare Access gates every UI route. Only
  `/.well-known/*` and `/api/mcp*` bypass it ([ci-cd.md](../runbooks/ci-cd.md) →
  Preview access setup). A new **protocol** endpoint needs a bypass app
  in the Cloudflare dashboard (maintainer step). A new UI route doesn't.

## 7. The right panel

The frame has **one right-side panel**, and the address says what is in it:
`?card=<id>`, `?chat=1` or `?settings=1`, plus `on=<board>` when that board
is not the page in the middle (`src/lib/nav/panel.ts`). Open and close it
through those helpers, never with a signal of your own, so back and refresh
work. A new kind of panel should:

1. Become a new parameter in `src/lib/nav/panel.ts`.
2. Render from `src/components/board/route/BoardPanels.tsx`, which the
   board page and the frame's panel for another board both use.
3. Use the shared width: `createPanelWidth()` (`src/lib/panel-width.ts`).
4. If it shows a conversation, register as open while visible
   (`openBoardChat` / `openCardScope` in `src/lib/open-scopes.ts`).
5. Read the board engine's `view()` and the entity store. Don't start its
   own producer.
6. Sit inside its own `PanelBoundary` (section 2).

## 8. Prove it

- UI evidence per the PR template: before/after recording or screenshots
  in light and dark mode. `pnpm pr:pictures <PR> <files>` stores them and
  prints the Markdown.
- The canonical test if the page shows entity names.
- Offline: open the page, go offline, reload. App routes should paint the
  saved data, read only (ADR-0026).
- `pnpm preflight` (format, lint, typecheck, knip, unit tests, build).

## Checklist

- [ ] File under `src/routes/`; props read, not destructured; links via `paths`
- [ ] Route file stays under ~300 lines; panels/sections in `src/components/`
- [ ] `<PanelBoundary name="…" route="…">` around the page region and each panel — every new panel gets a boundary (#118)
- [ ] Address in `src/lib/nav/addresses.ts` (app) or the public list in `src/server/auth-guard.ts`; `auth-guard.test.ts` green
- [ ] New third-party origins added to the CSP in `src/server/security-headers.ts`
- [ ] Reads via server fns + `liveQuery`; writes via an engine + op registry; no fetch in components
- [ ] `cachedStream` + `perfFirstValue` for a warm open
- [ ] App route added to **both** `src/sw.ts` and `src/lib/sw-update.ts` lists (or to the never-shell list)
- [ ] Public: `SeoHead` + sitemap
- [ ] Panel: an address parameter, shared width, open-scope registration; `<Page>` and scroll areas
- [ ] Light + dark evidence; `pnpm preflight` green
