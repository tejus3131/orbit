# ADR-0044: One question, saved on the account, in three countries

**Status:** Accepted; the display name goes along since [0063](./0063-a-display-name-in-analytics.md), and changed terms ask in a popup and visitors are not asked since [0064](./0064-changed-terms-ask-in-a-popup.md) · **Date:** 2026-12-31 · **Implementation:** done (verified 2026-12-31)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-31

## Context

[ADR-0038](./0038-tracking-with-consent.md) asked each browser, in two different
ways depending on the country, and kept the answer in that browser. So the server
never knew it, a second device asked again, nothing proved what somebody had agreed
to, and nobody ever had to accept the terms. The maintainer wants to see everything
about how Orbit is used, wants people to agree to it, and wants Orbit open only
where the rules have been looked at.

What the rules ask for, as we read them (we are not lawyers):

- **India** (DPDP Act, consent rules from 2027-05-13): a clear yes, as easy to take
  back as to give, and no tracking of people under 18.
- **United Kingdom** (PECR and UK GDPR): a yes that is separate from the terms and
  not ticked in advance. The regulator says to wait about six months after a no.
- **United States**: the policy must say what happens, and that must be true.

## Decision

- **One question for everyone.** The welcome page after the first sign-in has two
  boxes. The first is needed: 18 or older, and agrees to the terms and the privacy
  policy. The second is not: help make Orbit better. It is never ticked in advance.
- **The answer belongs to the account** (`account_consents`), on every device. Every
  answer is also written to `consent_log`: what, which version, when, where in the
  app and from which country. Settings and the policy page change the same answer.
- **After a no we ask again**, in a small card that blocks nothing: after 1 day,
  3 days, 7 days, and then every second week. Someone who had said yes and turned it
  off is asked every second week. **Only in India and the United States.** Everywhere
  else a no holds for six months.
- **With a yes, everything about use is linked to the account**: visits, recordings,
  errors, server calls and agent calls with the board and card they were about.
  **Without it**, use is counted without a person;
  agent calls name the connection only. Nothing people write is ever sent.
- **Deleting an account erases its analytics too.** The id waits in
  `analytics_erasures` until the server told PostHog to delete the person, the events
  and the recordings.
- **Orbit is open in India, the United States and the United Kingdom.** Everyone else
  gets a page that says so. The three are in the code, so PostHog being away never
  closes Orbit; the flag `open-in-country` can open more without a release.
- **A closed country does not lock people out of their data.** Exporting and
  deleting work for somebody signed in, everybody else writes to us, and agents that
  are already connected keep working. How it looks and is enforced:
  [ADR-0046](0046-a-closed-country-replaces-the-app.md).

## Consequences (good, bad, and what this rules out)

- Everybody sees the welcome page once more, also people who already use Orbit, and
  again whenever `TERMS_VERSION` changes.
- Somebody on a trip or behind a VPN in another country cannot use Orbit there.
- Fewer people are followed than there are people: a no is a no.
- The deletion needs a PostHog key that may delete people. Without
  `POSTHOG_ERASE_KEY` the requests wait, and
  [posthog.md](../runbooks/posthog.md) says how to add it.
- The answer to the terms is one version string. A change of a comma must not change
  it; a change people must agree to must.
- It replaces three points of ADR-0038: the answer belongs to the browser, the notice
  differs by country, and people who do not want to be recorded should not use Orbit.
  Its rule about content stands.

## Verification (how we'll know it's implemented: test, metric, query)

`supabase/tests/75_consent.test.sql`, `src/lib/consent-rules.test.ts`,
`src/server/analytics-erasure.test.ts`, `src/server/countries.test.ts` and
`e2e/j17-welcome.spec.ts`.
