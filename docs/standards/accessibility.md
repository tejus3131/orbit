# Accessibility standard

**Type:** Standard  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-03  
**Last verified:** 2026-12-04  
**Describes:** current  
**Review trigger:** a new route or app-level layout chrome is added, the axe gate's allow-list changes, or an assistive-tech bug is reported  
**Purpose:** The rules that keep every page's accessibility tree — landmarks first — correct, and the automated gate that enforces what a machine can check, so screen readers and keyboard navigation can rely on the document's structure.

## 1. Landmarks: exactly one `<main>` per page

Every route owns its content landmark: the page's single `<main>` is the
route's own root element (`src/routes/…` renders it). The document must
hold **exactly one `<main>` after a full load of any route** — a second,
dead copy ahead of the live one is how a detached hydration shows up
(board #229), and it breaks landmark-based navigation ("jump to main"
lands on a corpse, not the page).

Rules:

1. **App chrome never uses a landmark element.** The router outlet's
   loading fallback and anything `src/App.tsx` renders around it is
   chrome, not content: it must not render `<main>`, `<nav>`, or
   `<header>`-as-landmark. The app bar in `src/App.tsx` uses `<nav>`
   once — the page's only nav landmark — and the outlet's fallback is a
   plain `<div role="status">` (a loading state announces itself, it
   doesn't claim to be the content).
2. **One owner per landmark per page**: one `<main>` (the route), one
   `<nav>` (the app bar), one `<header>` only when the route itself has
   a page header (the board's toolbar is a `<header>` inside its
   `<main>` — a section-scoped header, not a second page header).
3. **Loading and status states use `role="status"`** (an implicit polite
   live region), never a landmark: they describe a wait, not a place.
4. **The e2e gate holds it**: `e2e/j8-landmarks.spec.ts` full-loads
   every reachable route and asserts one `<main>`; a route or chrome
   change that breaks the invariant fails the suite, not a user.

## 2. The rest, as it stands today

- Interactive controls are real buttons/links/inputs with names — the
  journeys address them by role (`e2e/support/board.ts`); never add a
  `div`-with-onClick where a button belongs.
- Focus and keyboard flow through the tab order the DOM gives; portals
  (drawers, panels) keep their close affordances reachable.
- Color is never the only signal (badges carry text; presence dots sit
  beside names).

The axe gate (§3) mechanically holds the parts of this a machine can
read — names, labels, roles, contrast. The rest — keyboard flow through
portals, focus order, what a screen reader announces beyond the tree —
stays held by review; a regression there is a card, not a sweep.

## 3. The automated gate: axe over every journey page (#163)

`e2e/j11-a11y-axe.spec.ts` runs axe-core (`@axe-core/playwright`) over
every page the journeys reach — the public pages signed out
(`/sign-in`, `/contact`, `/legal/terms`, `/legal/privacy`, `/docs/mcp`,
the 404 shell), the app pages signed in (`/`, the board, `/profile`,
`/search`, `/u/:userId`, the members, tags and team pages), the invite
route's error card, the MCP consent page, and the connection manage
page — and **fails the suite on serious and critical violations**. It
runs as part of `pnpm test:e2e`, so every PR that touches UI, server or
DB paths runs it. Each page is scanned at one full load, in light
mode, after its real content paints (`gotoHydrated` + a per-page
readiness wait — never its loading shell).

The gate's contract lives in `e2e/support/a11y.ts`:

- **The allow-list is explicit and can only shrink.** An entry is one
  axe rule id on one swept page, each with a one-line reason; an entry
  whose violation stops firing is STALE and fails the sweep — it is
  deleted together with the fix that removed the violation. No rule is
  disabled wholesale: that is a bug being waved through.
- **Every entry is a bug on the record.** The reason says what the
  violation costs and what fixes it. Today the list holds one systemic
  item: `color-contrast` on every swept page — secondary text at
  neutral-400 (≈2.4:1) and small badge/eyebrow pairs under WCAG AA,
  a design-token pass (see
  [`design-system.md`](./design-system.md)), not a per-page patch; the
  same rule also false-positives on Tailwind 4 oklch pairs
  (white-on-indigo buttons), which no code change fixes.
- Moderate and minor axe findings do not fail the suite; they are
  triaged in review.

Out of the gate's reach, on purpose:

- **The invite page's accepting state** — accepting a real invite
  mutates workspace membership, which `e2e/j5-invite-access.spec.ts`
  owns; the sweep reads the route component through its unknown-token
  error card instead.
- **Visual-regression snapshots** — platform-dependent (font
  rendering, GPU raster), deliberately left out of this card.
- **Drawers, toasts and other interactive states, and dark mode** —
  the sweep judges one full load per page; extending it is follow-up
  work, not a promise of the current gate.

## Related

- The routes and their `<main>` roots: `src/routes/`, the outlet chrome:
  `src/App.tsx`
- The one-`<main>` journeys: `e2e/j0-dashboard-boards.spec.ts`,
  `e2e/j8-landmarks.spec.ts`
- The axe gate and its allow-list: `e2e/j11-a11y-axe.spec.ts`,
  `e2e/support/a11y.ts`
- The hydration-detachment bug family: #229, #234
  (`src/lib/sync/engine.ts`, the outbox effect comment)
