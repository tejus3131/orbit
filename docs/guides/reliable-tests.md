# Write a test that only fails when the code is wrong

**Type:** Guide
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-07
**Last verified:** 2026-12-07
**Describes:** current
**Purpose:** The rules that keep a red CI run meaningful. Read before adding or changing a test.

A red check has to mean "your change broke something". A test that fails
for any other reason costs more than the bug it might catch, because it
teaches everyone to re-run instead of read. How the suites are laid out
is in [`testing.md`](./testing.md); this page is about not lying.

## What the repo enforces

| Rule                                                  | Enforced by                                                          |
| ----------------------------------------------------- | -------------------------------------------------------------------- |
| One journey at a time on each database                | `workers: 1` in [`playwright.config.ts`](../../playwright.config.ts) |
| A journey leaves the shared seed as it found it       | the guard in [`e2e/support/test.ts`](../../e2e/support/test.ts)      |
| Journeys take `test` from there, so the guard applies | `scripts/check-e2e.mjs` (part of `pnpm lint`)                        |
| No journey sleeps with `waitForTimeout`               | `scripts/check-e2e.mjs`                                              |
| A new or changed spec passes three times, no retry    | the `repeat` job in `e2e-full`                                       |
| A flaky journey does not stay unnoticed               | nightly runs use `--fail-on-flaky-tests`                             |

Do not weaken one of these to get a PR green.

## Own what you change

All journeys in a shard share one database, and their order changes
whenever a test is added or the shard count moves.

- **Create the rows you mutate**, under a run-unique name. For a person,
  use `createTempMember` from
  [`e2e/support/fixtures.ts`](../../e2e/support/fixtures.ts).
- **Never change a seeded person's role, membership or grants** if you
  can avoid it. Undoing the visible change is often not enough: app
  rules have side effects. Promoting a member to admin deletes their
  per-board grants, and demoting them does not bring those back.
- If you must change seeded state, restore it in a `finally`, including
  the side effects. The guard compares the rows, so it will tell you.
  The restore belongs to the test that made the change: a separate
  "restores the seed" test leaves it changed in between, and does not
  run before a retry.
- Do not depend on another test having run first, and do not depend on
  it _not_ having run. Assert on your own run id, or on a count you read
  at the start, never on "the first row" or "exactly 3 boards".

## Wait for facts, not for time

- Wait for something the app shows: a row, a badge clearing, a response.
  A fixed sleep guesses how fast the machine is, and CI runners are
  slower and uneven. `waitForTimeout` is refused in journeys.
- Before counting requests or reading a starting value, use
  `waitForQuiet` from
  [`e2e/support/quiet.ts`](../../e2e/support/quiet.ts). A badge read
  before its data lands says 0.
- `holdFor` (same file) is only for giving a thing that must **not**
  happen the chance to happen, and for server rate limits.
- Use web-first assertions (`await expect(locator).toBeVisible()`), which
  retry. A value read once with `locator.count()` or `isVisible()` and
  then compared does not.
- After a full load, `gotoHydrated` before clicking.
- Make the condition you test certain, instead of hoping to hit a
  window. "Kill the socket and write before it reconnects" is a race;
  "block reconnects, write, then unblock" is not.

## Before going offline or dragging

- Cut the network only once the device holds what the next step needs.
  The app downloads panels and saves lists a moment **after** the screen
  renders: use `boardPanelsLoaded` or `boardListSaved` from
  [`e2e/support/board.ts`](../../e2e/support/board.ts).
- Drag only after `waitForQuiet`. A refresh that re-renders the card
  mid-drag drops the drag without a word.

## Counting requests

"Zero refetches" assertions are the most fragile and the most valuable.

- Call `muteBackgroundPolls` on the watched page **before** it loads.
  The app re-reads on a 20 s timer, and a tick inside your window looks
  exactly like a refetch your write caused. A test that passes only
  because its window usually closes before the tick fails on a slow
  runner.
- Open the counting window after `waitForQuiet`.
- Count only the observer's own requests, and only the kind you mean.
- Count requests by when they were **sent**, not when they were
  answered. A read already on its way when you cut the network (or open
  the window) still answers afterwards.
- Know everything your write triggers. One click can fire several
  access changes, and each can rotate a realtime topic and cause one
  legitimate re-read.
- Do not raise a limit to get green. Find which request is extra: it is
  either a real regression or a wrong model of the app.

## Retries hide things

A retry starts from whatever the first attempt left behind, so it can
pass for the wrong reason. The role-change journey failed on every first
attempt and passed on every retry, because the first attempt had already
deleted the grants that caused the extra read.

Treat "flaky" in a report as a failure you have not read yet.

## When a run is red

1. Read the **first** failure in the first attempt. Later ones, and the
   retry, are often fallout.
2. Ask what ran before it on the same shard. The victim is not always
   the cause.
3. Reproduce on a fresh database (`pnpm dev:reset`), alone, then after
   its neighbours. Passes alone but fails after another test means
   shared state.
4. Check the assumption, not only the symptom. In row 7's case the trace
   showed the server refusing a channel; the question was whether the
   user still had access, and they did not.
5. Fix the cause. Do not add a sleep, raise a timeout, add retries or
   skip the test.

## Checklist

- [ ] Imports `test` from `./support/test`.
- [ ] Creates what it mutates; cleanup is in a `finally`.
- [ ] No `holdFor` stands in for a signal.
- [ ] A request-counting journey mutes the polls and waits for quiet.
- [ ] Passes alone on a fresh database, and with `--repeat-each=3`.
- [ ] Fails when the behaviour it guards is broken. A test that cannot
      go red proves nothing.
