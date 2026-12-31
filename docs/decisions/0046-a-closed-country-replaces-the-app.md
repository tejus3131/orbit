# ADR-0046: Where Orbit is closed, the closed screen replaces the app

**Status:** Accepted · **Date:** 2026-12-31 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-31

## Context (forces at play, constraints)

ADR-0044 opened Orbit in three countries. Everybody else was sent to
`/unavailable`. That page had the header and the footer of the site, so it linked
to pages that did not open, and the export and the deletion were on another page
again. Worse, only page loads were stopped: the server functions behind the pages
still answered.

## Decision

- **The address stays and the app is replaced.** The router's root layout
  (`App.tsx`) draws `ClosedApp` instead of everything else. In Solid Router a page
  is created, and its `preload` runs, only when the root draws `props.children`.
  So nothing of the page is made, neither on the server nor in the browser. The
  answer is a 403.
- **The server enforces it.** Only the server knows the country, and a layout
  protects no data. `countryGate`, a middleware, writes the country on the request
  for the layout and refuses every server function outside a short list. The list
  names what is allowed, so a new function is closed until somebody adds it.
- **One screen with all there is to do:** write to us; for somebody signed in on that
  device also sign out, export, delete. It links to nothing that would not open.
- **Nobody signs in there.** A sign-in page would be one more thing to keep working
  for the few who need it. They write from the address of their account, and the
  maintainer exports or deletes for them.
- **Let through:** unsubscribing; the export; agents that are already connected.
- **An app that is already open** gets a refusal with `X-Orbit-Closed` and reloads.

Not chosen: a redirect (loses the address, and is a page of its own), a layout
alone (hides, but the data still answers), a middleware alone that rewrites the
address (the browser's router would draw the other page), and blocking at
Cloudflare (nobody could reach their data).

## Consequences (good, bad, and what this rules out)

- Good: one place decides, and back in an open country the same address works.
- The terms and the privacy policy cannot be read from a closed country. The
  contact address is on the screen.
- Requests by email are handled by hand: check that the mail comes from the address of
  the account before anything is sent or deleted.
- A function needed on the closed screen must be added to `STILL_ANSWERS`.
- Live updates go from the browser to Supabase, not through this gate. Row-level
  security guards them as always, and the closed screen opens none.
- Somebody who owns a workspace with other people cannot transfer it from there,
  and so cannot delete the account. The screen says to write to us.

## Verification (how we'll know it's implemented: test, metric, query)

`src/server/countries.test.ts` (what is let through and refused) and
`e2e/j17-welcome.spec.ts` (every address keeps its place, answers 403 and asks for
none of its data; exporting, deleting and signing out work; nobody can sign in).
