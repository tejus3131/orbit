# ADR-0042: Release and policy emails go out after their own approval

**Status:** Accepted; when an approved email goes out is decided by [ADR-0062](./0062-approved-emails-wait-in-a-queue.md) · **Date:** 2026-12-28 · **Implementation:** done (verified 2026-12-28)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-29

## Context

People should hear by email what a release brings, and that the terms or the
privacy policy changed. An email cannot be taken back, so a person must read it
first, as it arrives in a mail app. The mail provider allows 100 emails a day,
and sign-in links use the same 100.

## Decision

- **The text is a file in the repository**, `content/emails/release-X.Y.Z.md`,
  `blog-YYYY-MM-DD.md` or `policy-YYYY-MM-DD.md`, so it is reviewed in the release
  PR. No file, no email.
- **A release has no email unless the maintainer asks for one.** New blog posts are
  told together, weekly or every two weeks. A policy email comes only with a change
  of the terms or the policy. (Added 2026-12-29.)
- **Approving a production deploy sends one test copy, to our own address.** The
  approval page shows the text.
- **A second run, `send-emails`, asks for its own approval** and then sends to
  everyone. Each email has its own run, so one can go out and another not. It is a run of its own because GitHub does not say whether a second
  job of one run would ask again.
- **The app sends; the workflow only approves.** The workflow writes the text and
  the approval into the database. The route that sends takes nothing from its
  caller but the name, so it needs no secret, and no address reaches GitHub.
- **Once per person.** One row per person and email, and its id is the provider's
  idempotency key.
- **At most 50 a day**, so that sign-in links always get through.
- **News can be turned off**, in Notifications or by the link in the email. A
  policy change goes to everybody.

## Consequences (good, bad, and what this rules out)

- With more than 50 people, the queue goes on the next day by itself (ADR-0062).
  When that takes too long, move to a paid mail plan.
- A text that was approved never changes. A correction is a new email.
- Preview sends only the test copy.

## Verification (how we'll know it's implemented: test, metric, query)

`supabase/tests/69_news_emails.test.sql`, `src/server/news-emails.test.ts`,
`src/lib/emails.test.tsx`.
