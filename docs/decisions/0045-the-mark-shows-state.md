# ADR-0045: The mark shows what a page is doing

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
  tick is done, broken is an error, dull is offline. There is one drawing,
  `OrbitMark`, and nothing is drawn around the logo: no ring, only a badge that names the state.
- **Every page that is not the one asked for has its own state.** Half gone is
  a wrong address, under a lock is no access, turning slowly is wait a little.
  Only a breakdown is broken.
- **Beside words it is the same shape in the text's own colour.** It turns in
  the button that was pressed and next to a small "Loading…", becomes a tick
  beside "Saved", and is broken beside an error. This part is only CSS: it
  works before the page's scripts arrive, and no page gets heavier.
- **The top bar has one for everything else.** Any server call or page change
  that a press started turns it after 400 ms, then ticks or breaks. It listens
  to all server calls in one place, so a new feature is covered without doing
  anything. What the app does by itself is not shown.
- **Content that has a shape keeps its skeleton.**
- **Nothing flashes.** A skeleton waits 200 ms and a page's mark one second.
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
- A change shown at once and saved behind it (moving a card) has no loader in its
  place; only the top bar shows it, when it is slow.
- Whether a call changed something is read from the function's name (`get`,
  `read`, `mark`…). A reading function with another first word would get a tick.
- The router could say that a page is on its way, but that part of it adds
  7 KiB to every page. `leaving.ts` watches links instead, so a page change
  without a link shows only its server calls.
- The logo moves inside the app, which `brand-guidelines.md` otherwise rules
  out. The exception is only for these states.

## Verification (how we'll know it's implemented: test, metric, query)

`e2e/j18-progress.spec.ts` holds a sign-in, a save and a page change on the wire and
checks what is shown while they wait and after they fail; `in-progress.test.tsx`
and `leaving.test.tsx` cover the rules. `e2e/j2-mcp-consent.spec.ts` allows an app with its own scheme and checks the tab
that is left, and a refresh. `consent.test.tsx`, `LazyPanel.test.tsx` and
`StatusPage.test.tsx` cover the rest. `/playground/components/mark` shows every
state in both themes.
