# ADR-0063: Analytics shows a display name, after a yes

**Status:** Accepted; who said yes before is asked in a popup since [0064](./0064-changed-terms-ask-in-a-popup.md) · **Date:** 2027-01-01 · **Implementation:** implemented (`src/lib/consent-rules.ts`, `src/lib/telemetry-sdk.ts`, `src/components/FlagSync.tsx`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

Adds one thing to [ADR-0044](./0044-one-question-on-the-account.md).

## Context

PostHog showed people as account ids. Nobody could tell who met an error or whose
visits they were reading without looking each id up in the database. The privacy
policy promises that email addresses are never sent.

## Decision

- **The display name is sent as the person property `name`,** which PostHog shows
  instead of the id. Nothing else about the person is sent, and events carry no name.
- **Only after a yes to the terms that say so.** `TERMS_VERSION` changed, so everyone
  sees the welcome page once more and answers again. An earlier yes sends no name.
- **Never an email address,** also not one typed as a name.
- **A new name replaces the old one** at the next visit.

## Consequences (good, bad, and what this rules out)

- Visitors, and people who said no, stay without a name.
- A no after a yes stops new records. The name already there stays until the account is
  deleted, like the records it belongs to.
- Deleting an account must reach PostHog, so `POSTHOG_ERASE_KEY` has to be set before
  this goes to production.

## Verification (how we'll know it's implemented: test, metric, query)

`src/lib/consent-rules.test.ts`, `src/lib/tracking.test.tsx`, `src/lib/flags/flags.test.tsx`.
