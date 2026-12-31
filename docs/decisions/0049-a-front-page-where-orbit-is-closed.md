# ADR-0049: A visitor where Orbit is closed sees a front page and can say they want it

**Status:** Accepted · **Date:** 2026-12-31 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-31

## Context (forces at play, constraints)

ADR-0046 shows one screen at every address where Orbit is not open. It was made
for somebody who has an account. A visitor learned only that a thing they had never
seen was not for them, and the one way to say "I want this" was to write an email.

## Decision

- **Signed out there, every address shows `ClosedLanding`:** the landing page's
  picture and features, that Orbit is not open in that country yet, a button to say
  they want it, GitHub and our email address. No sign-in, and no link to a page of
  Orbit, because none opens. Everything else of ADR-0046 stands: the address stays,
  the answer is a 403, and the server refuses what it refused before.
- **The button counts a country, not a person.** `POST /api/interest` sends
  `country_wanted` with the country and nothing else. No cookie, no address, no id.
- **Whoever wants an answer writes an email.**
- **Signed in there** the screen of ADR-0046 stays: sign out, export, delete.

Not chosen: a waiting list with email addresses. It would collect personal data in
exactly the countries that are closed because of the duties that come with it.

## Consequences (good, bad, and what this rules out)

- Good: the count says where to open next, beside `country_blocked`.
- The count is a hint. The same person can press again on another day.
- Nobody can be told when Orbit opens in their country, unless they wrote.

## Verification (how we'll know it's implemented: test, metric, query)

`src/routes/api/interest.test.ts` and `e2e/j17-welcome.spec.ts` (only GitHub and
email are linked, the button thanks, nobody signs in).
