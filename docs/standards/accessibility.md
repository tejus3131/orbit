# Accessibility standard

**Type:** Standard  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-03  
**Last verified:** 2026-12-03  
**Describes:** current  
**Review trigger:** a new route or app-level layout chrome is added, or an assistive-tech bug is reported  
**Purpose:** The rules that keep every page's accessibility tree — landmarks first — correct, so screen readers and keyboard navigation can rely on the document's structure.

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

These are held by review, not yet by a checker; a regression here is a
card, not a sweep.

## Related

- The routes and their `<main>` roots: `src/routes/`, the outlet chrome:
  `src/App.tsx`
- The one-`<main>` journeys: `e2e/j0-dashboard-boards.spec.ts`,
  `e2e/j8-landmarks.spec.ts`
- The hydration-detachment bug family: #229, #234
  (`src/lib/sync.ts`, the outbox effect comment)
