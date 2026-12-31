# ADR-0044: The mark shows what a page is doing

**Status:** Accepted · **Date:** 2026-12-31 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-31

## Context

A page that was loading said "Loading…" in four slightly different ways, or
nothing. A page that failed was plain text. A part of a page whose file did not
download took the whole board or the whole app with it.

The consent page had the worst case. After **Allow** it sent the browser to the
agent's callback. For a desktop app that callback is the app's own address
(`cursor://…`): the app opens over the browser and the page never leaves. The
person came back to the same form, with its button still busy.

## Decision

- **The logo is the state of a page.** Turning is loading, filling is saving, a
  tick is done, broken is an error, dull is offline. There is one component,
  `OrbitMark`, and nothing is drawn around the logo: no ring, no second shape.
- **Only for a page or panel with nothing else to show.** Content that has a
  shape keeps its skeleton.
- **Nothing flashes.** A skeleton waits 200 ms and a mark one second.
- **A part that ships in its own file sits in a `LazyPanel`.** If the file does
  not download, that part closes, a toast says so, and opening it tries again.
- **An answer ends the consent page.** The form is replaced the moment a button
  is pressed and only an error brings it back. **Allow** shows the tick for
  about a second, then calls the app. If the tab is still there, it says to
  close it and offers **Open** for an app that did not start.
- **A refresh does not ask again.** The tab remembers that the request was
  answered, never the code or the address it went to.
- **Deny does not call the app.** Its callback address is only its own claim,
  so nothing is sent there. The app's request runs out by itself.

## Consequences (good, bad, and what this rules out)

- Good: every wait and every failure looks like Orbit, and a tab left behind by
  a desktop app says it can be closed.
- Allowing an agent takes about a second longer than it has to.
- A browser cannot tell a page whether an app opened. The finished page is
  therefore right in both cases, instead of guessing.
- The logo moves inside the app, which `brand-guidelines.md` otherwise rules
  out. The exception is only for these states.

## Verification (how we'll know it's implemented: test, metric, query)

`e2e/j2-mcp-consent.spec.ts` allows an app with its own scheme and checks the tab
that is left, and a refresh. `consent.test.tsx`, `LazyPanel.test.tsx` and
`StatusPage.test.tsx` cover the rest. `/playground/components/mark` shows every
state in both themes.
