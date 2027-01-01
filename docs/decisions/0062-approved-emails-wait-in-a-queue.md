# ADR-0062: Approved emails wait in one queue, six hours apart

**Status:** Accepted · **Date:** 2027-01-01 · **Implementation:** implemented (`supabase/migrations/0187_email_queue.sql`, `.github/workflows/email-queue.yml`, `scripts/send-emails.mjs`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

Adds to [ADR-0042](./0042-emails-need-an-approval.md), which stays: every email is
read and approved by the maintainer first.

## Context

One release can bring a policy email, a release email and a blog email. Each went
out the moment it was approved, so people could get three within a minute, in any
order.

## Decision

- **Approving an email puts it into a queue.** Nothing else has to be done, and
  more can be added at any time.
- **One at a time, six hours apart.** The next one starts six hours after the last
  copy of the one before went out. It is checked every half hour. The six can be
  changed, from 0 to 168.
- **"Send now"** puts one email before all others, and it waits for nothing. It
  still needs its approval, and the limit of 50 a day still holds.
- **The most important first:** the terms and the privacy policy, then releases,
  then the blog; within a kind the older one.
- **An important one without an answer holds the others for a day,** so that the
  order does not depend on which approval was clicked first. After a day it counts
  as turned down.
- **The database decides the turn,** inside the same call that hands out people. A
  call for another email gets nobody, whoever makes it.
- **The timer is a workflow without secrets.** It can only say "go on".
- An address that the mail provider refuses for good is passed over and does not
  hold up the rest.

## Consequences (good, bad, and what this rules out)

- Good: a long email that meets the limit of 50 a day goes on by itself.
- An approved email can still wait for hours or, behind a long one, for days.
  Taking it back is done in the database.
- GitHub may run a timer late, so six hours can become a little more.

## Verification

- `supabase/tests/82_email_queue.test.sql`, `src/server/news-emails.test.ts`.
