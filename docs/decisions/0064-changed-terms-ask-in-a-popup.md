# ADR-0064: Changed terms ask in a small popup, and visitors are not asked

**Status:** Accepted · **Date:** 2027-01-01 · **Implementation:** implemented (`src/components/TermsPopup.tsx`, `src/components/TrackingNotice.tsx`, `src/lib/consent-rules.ts`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

Changes two things in [ADR-0044](./0044-one-question-on-the-account.md): what happens when the
terms change, and whether a visitor is asked about being recorded.

## Context

Every new `TERMS_VERSION` sent everyone back through the welcome page: name, picture, both
boxes. That page is for somebody new. For everyone else it was a detour away from what they
had opened, and it asked people who had said no to recording once more, before the time we
promised to wait.

And a visitor who opened the website for the first time was met by a card that asks to record
them, before they knew what Orbit is.

## Decision

- **The welcome page is only for someone who never agreed to any terms.**
- **Someone who agreed before gets a small popup** over the page they opened: links to the
  terms and the privacy policy, and one button, "Agree and continue". It cannot be closed
  without an answer. Signing out, and exporting or deleting your data, are in it.
- **The question about recording comes along only for an older yes.** `RECORDING_VERSION` is
  the version that last changed what we record. Who said yes before it answers again, with a
  box that is not ticked. Everyone else keeps the answer they gave.
- **A visitor is never asked.** They are counted without a cookie, an id or a recording. The
  switch on `/usage-data` stays for who wants to choose. The question comes after signing in.
- **Not without a connection.** The answer could not be saved, and what is on the device stays
  readable ([ADR-0026](./0026-offline-is-read-only.md)).

## Consequences (good, bad, and what this rules out)

- Whoever changes what is recorded must set `RECORDING_VERSION` to the new `TERMS_VERSION`.
  Otherwise an old yes would count for something it never covered.
- Someone who had said yes and only presses the button is no longer recorded. That is the
  price of a real yes.
- There are no recordings of visits to the public pages, except from people who turned it on.
  How many come, from where and how far they get is still counted.
- Accounts from before there were terms still see the welcome page, once.
- The popup is the app asking, not a lock: the server does not refuse calls of somebody who
  has not agreed yet. That was so with the page too.

## Verification (how we'll know it's implemented: test, metric, query)

`src/lib/consent-rules.test.ts`, `src/components/TermsPopup.test.tsx`,
`src/components/TrackingNotice.test.tsx`, `src/routes/auth/confirm.test.ts` and `e2e/j17-welcome.spec.ts`.
