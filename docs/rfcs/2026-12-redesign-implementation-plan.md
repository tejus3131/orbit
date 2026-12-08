# RFC: implementation plan — the new base, then the redesign, then one release

**Type:** Plan · **Status:** Accepted · **Card:** #165 · **Author:** Claude, with Tejus Gupta · **Date:** 2026-12-08
**Owner:** Tejus Gupta <hello@tejusgupta.dev> · **Created:** 2026-12-08 · **Last verified:** 2026-12-08
**Describes:** target
**Review trigger:** the order, a stage's exit test or the release rule changes
**Purpose:** Say what is built, in which order, and what must be accepted first.

## The one rule that shapes the rest

The next production release goes out when **P0 to P9 are done and
verified**. Until then everything lands on `preview`.

| Because of that                                  | We do                                                                                  |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| production stays on today's code for a long time | urgent fixes use the [hotfix path](../runbooks/hotfix.md), then come back to `preview` |
| production gets every database change at once    | rehearse on a copy of production data, several times, with a backup                    |
| "Done" means shipped, and nothing ships          | a card verified on `preview` counts as complete; it moves to Done at release           |
| nobody sees a half-built screen                  | no per-screen flags; new screens replace old ones on `preview`                         |

The single large release is the biggest risk in this plan. Rehearsal is
what pays for it.

## To accept before building

| When    | Document                                                              | State                                                               | Becomes                                                                                                                                                                           |
| ------- | --------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| now     | [Data model](./2026-12-data-model.md)                                 | accepted                                                            | ADR [0031](../decisions/0031-people-are-teams.md), [0032](../decisions/0032-every-conversation-is-a-channel.md), [0033](../decisions/0033-retention-and-private-conversations.md) |
| now     | Release hold and breaking migrations                                  | accepted                                                            | ADR [0034](../decisions/0034-one-release-after-the-redesign.md)                                                                                                                   |
| stage 2 | [UI foundations](./2026-12-ui-redesign-foundations.md)                | accepted                                                            | ADR [0035](../decisions/0035-generated-workspace-theme.md)                                                                                                                        |
| stage 3 | Navigation and app frame (#166)                                       | to write, short, from the [journeys](../product/journeys/README.md) | ADR: navigation and what it remembers                                                                                                                                             |
| stage 5 | Marketing and app split (#185)                                        | to write                                                            | ADR                                                                                                                                                                               |
| stage 6 | Sprints and card relations (#196); files (#201); safe deletion (#204) | to write, each just before its work                                 | ADRs                                                                                                                                                                              |
| stage 7 | Webhooks or a public API (#210)                                       | to decide                                                           | ADR                                                                                                                                                                               |
| later   | Live updates for channels and DMs                                     | to write with those screens                                         | amendment to ADR-0030                                                                                                                                                             |

Open product questions in the
[decisions list](../product/journeys/decisions.md): O8 and O9 before stage
3; O1 to O5 and O7 before the notification work; O10 before search; O11
before stage 5; O12 before stage 1.

## Order

| Stage             | What                                                                                                         | Finished when                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| 0 Ready           | local setup; accept the two "now" documents; merge the docs PR; check the cards already in Now and In review | one command runs a branch; no unchecked P0 to P5 card         |
| 1 Database        | the data model, in the slices below                                                                          | today's screens work on the new model on `preview`            |
| 2 UI base         | tokens, theme from a hue, type, icons, motion, elevation, components (#167 to #169)                          | every part shown in the playground, light, dark, several hues |
| 3 UI architecture | three panes, navigation memory, palette and shortcuts, the feedback loop, errors and empty states (#170)     | an empty app you can move around, with back and refresh right |
| 4 Pages           | one at a time, below                                                                                         | each page passes its journeys                                 |
| 5 Public site     | P7; can run beside stage 4 once stage 2 is done                                                              | P7 cards verified                                             |
| 6 Features        | P8 on the new base                                                                                           | P8 cards verified                                             |
| 7 Agents          | the rest of P9                                                                                               | P9 cards verified                                             |
| 8 Release         | full P0 to P9 pass, migration rehearsal, backup, release, watch                                              | production healthy                                            |

### Stage 1 slices

Each slice changes database, app, agent tools and tests together, and
leaves `preview` working.

1. accounts, person teams, seats and the `everyone` team
2. content and history point at teams; mentions rewritten once
3. one board access table and one access rule
4. events for workspace things, then notifications point at events
5. channels and messages
6. leaving, account deletion with the 30-day grace, and cleanup

Slice 1 (`0140`) adds the new teams beside `workspace_members`, which
stays the source of truth for now. Moving the workspace role to the person
team comes with slice 3; moving status there, and renaming `profiles` to
`accounts`, come with slice 6.

Today's screens need small changes to keep working. That work is thrown
away later; it is the price of a testable `preview`.

### Stage 4 order

| #   | Page                                                      | Why here                                           |
| --- | --------------------------------------------------------- | -------------------------------------------------- |
| 1   | board and card (#171, #172, #173, #264)                   | used most; proves the base                         |
| 2   | notifications (#179)                                      | closes the feedback loop                           |
| 3   | search and palette (#175)                                 | the way to reach everything                        |
| 4   | Home                                                      | needs the history from stage 1 and the parts above |
| 5   | people, teams, tags, settings, status (#174, #178)        |                                                    |
| 6   | you, agents, sign-in, first run (#180, #176)              |                                                    |
| 7   | phone and touch, accessibility, emails (#177, #181, #182) | a pass over everything                             |

#183, the rollout plan, becomes the stage 8 checklist.

### How each page is done

1. **Design on paper:** its journeys, layout at phone, tablet and desktop,
   every state, keys, motion, and the data it needs.
2. **Design on screen:** built with real components on seed data.
3. **You try it locally** and give feedback until it is right.
4. **Wire, test, review,** PR to `preview`.
5. **Verify on `preview`** and mark the card.

Steps 1 to 3 come before the card is Ready.

## Local setup

One command on any branch:

```text
pnpm local
```

| It does                                                 | So that                       |
| ------------------------------------------------------- | ----------------------------- |
| checks Docker, starts the database stack if needed      | nothing to remember           |
| resets the database when the branch's migrations differ | the schema matches the branch |
| passes the stack's local settings to the app            | no settings file to write     |
| starts the app with live reload on `localhost:3000`     | edits show at once            |
| prints the seeded accounts and the local mail page      | sign in by email link         |

- Docker runs the database. The app runs directly on your machine: inside
  Docker, live reload on a Mac is slower and nothing is gained.
- The seed grows with the model: teams, channels, notifications and
  history, so every page has something to show.
- One stack serves one branch at a time. Switching to a branch with other
  migrations resets local data.
