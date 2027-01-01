# ADR-0038: Full tracking, after people are told

**Status:** Accepted; the question and where its answer lives superseded by [0044](./0044-one-question-on-the-account.md) · **Date:** 2026-12-28 · **Implementation:** done (verified 2026-12-28)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-28

## Context

Orbit is free, and the maintainer wants to see everything about how it is
used: visits, clicks, recordings, errors, speed, agent calls, logs and traces.
The app ran PostHog in its cookieless mode, which never records a session and
cannot follow a person across visits. The policy promised exactly that, and it
promised to announce a change before it takes effect. In the EEA, the UK and
Switzerland, storing an analytics id on a device needs a yes first.

## Decision

- **Everything about use, nothing people write.** Pages, clicks, heatmaps,
  speed, errors, recordings, agent calls, logs and traces are recorded and
  linked to the account. Card text, comments, chat, searches, invite links,
  tool arguments, answers and error messages are not sent. Recordings hide all
  text, fields and attributes.
- **A click comes first, everywhere.** Until then usage is counted without
  cookies, an id or a recording. Where the law asks for a yes, or the country
  is unknown, the notice offers "Allow" and "Don't allow" with equal weight.
  Elsewhere it says what is recorded and offers "Got it".
- **The answer belongs to the browser.** It survives a sign-out, reaches the
  other open tabs, and can be changed in Your data and in the privacy policy.
- **The server's own records need no answer.** Logs, traces and agent calls
  store nothing on a device. They carry the account's id, and the policy says
  so.
- **The terms say it plainly:** the service is free, it is recorded, and people
  who do not want that should not use it, except where the law gives them the
  choice.

## Consequences (good, bad, and what this rules out)

- A person's visits, errors and agent calls can be read together.
- Visits by people who never answer stay anonymous, so counts of people are
  lower than the truth.
- Recordings count against PostHog's free 5,000 a month; the project
  records every allowed visit until a month comes near that.
- Sending content to analytics is ruled out. It would need a new decision and
  a new notice.
- This replaces the cookieless rule that ADR-0008's work shipped with.
