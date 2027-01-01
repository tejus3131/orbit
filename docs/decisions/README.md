# Architecture decision records

**Type:** Decision  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-01  
**Describes:** target (decisions); the Implementation column describes current  
**Review trigger:** a new ADR is added, or an ADR's implementation status changes  
**Purpose:** The index of every architecture decision, with its status and how far the code implements it.

Each decision lives in its own file under [`decisions/`](././),
written from [the ADR template](../process/templates/adr.md): context →
decision → consequences → verification. Decisions are **locked**:
reopening one takes a new ADR that supersedes it, never an edit. Until
2026-12-01 all ADRs lived in this file and two carried in-place
amendments; those amendments are now ADR-0018 and ADR-0019.

**Implementation** says how much of the decision the code does today:
`not started`, `partial`, or `done (verified YYYY-MM-DD)`. It was checked
against the code on 2026-12-01; each ADR's _Verification_ section cites the
paths. Whether a decision is implemented is tracked on the Orbit board;
this column is a snapshot.

Older docs cite decisions as "ADR-N" (for example ADR-5). ADR-N is the same
decision as ADR-000N below.

| ADR                                                         | Title                                                                                                        | Status                                              | Implementation                             |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------ |
| [0001](./0001-normalized-entity-store.md)                   | Normalized entity store as client truth                                                                      | Accepted                                            | partial                                    |
| [0002](./0002-per-entity-cache-keys.md)                     | Per-entity cache keys                                                                                        | Accepted                                            | partial                                    |
| [0003](./0003-typed-row-events-on-scoped-topics.md)         | Typed row events on scoped topics; resync is a fallback                                                      | Accepted                                            | implemented                                |
| [0004](./0004-one-events-table.md)                          | One events table (Jira changegroup pattern)                                                                  | Accepted                                            | done (verified 2026-12-01)                 |
| [0005](./0005-single-write-path.md)                         | Single write path — decompose `mcp_exec`                                                                     | Accepted                                            | partial                                    |
| [0006](./0006-outbox-semantics-unchanged.md)                | Outbox engine semantics unchanged                                                                            | Accepted                                            | done (verified 2026-12-01)                 |
| [0007](./0007-materialized-counters.md)                     | Materialized counters                                                                                        | Accepted                                            | done (verified 2026-12-01)                 |
| [0008](./0008-observability-posthog-workers-logs.md)        | Observability = PostHog free + Workers Logs + perf counters                                                  | Accepted                                            | done (verified 2026-12-01)                 |
| [0009](./0009-non-goals.md)                                 | Non-goals (explicit)                                                                                         | Accepted                                            | done (verified 2026-12-01)                 |
| [0010](./0010-durable-objects-escape-hatch.md)              | Escape hatch — Durable Objects hub at the connection ceiling                                                 | Accepted                                            | not started (deliberately)                 |
| [0011](./0011-branch-model.md)                              | Branch model — `main` = prod, `preview` = integration                                                        | Accepted                                            | done (verified 2026-12-01)                 |
| [0012](./0012-two-supabase-projects.md)                     | Two Supabase projects; migrations are the only schema path                                                   | Accepted                                            | done (verified 2026-12-01)                 |
| [0013](./0013-preview-behind-cloudflare-access.md)          | Preview is private — Cloudflare Access                                                                       | Accepted                                            | done (dashboard config; not in code)       |
| [0014](./0014-path-based-ordered-deploys.md)                | Path-based deploys, ordered                                                                                  | Accepted                                            | done (verified 2026-12-01)                 |
| [0015](./0015-ci-credentials-policy.md)                     | CI credentials policy                                                                                        | Accepted                                            | partial                                    |
| [0016](./0016-frozen-design-token-layer.md)                 | Frozen design token layer                                                                                    | Superseded by 0035; prefix by 0018                  | partial                                    |
| [0017](./0017-typed-flag-boundary-and-playground.md)        | Typed flag boundary and server-gated developer playground                                                    | Accepted; playground access superseded by 0019      | done (verified 2026-12-01)                 |
| [0018](./0018-orb-token-prefix.md)                          | Design token prefix `--fd-*` → `--orb-*`                                                                     | Accepted                                            | done (verified 2026-12-01)                 |
| [0019](./0019-playground-access-env-gated.md)               | Developer playground access is environment-gated                                                             | Accepted                                            | done (verified 2026-12-01)                 |
| [0020](./0020-source-available-issues-only.md)              | Source-available licence and an issues-only contribution model                                               | Accepted                                            | done (verified 2026-12-01)                 |
| [0021](./0021-created-workspace-joins-connection-scope.md)  | A workspace created through a scoped MCP connection joins that connection's scope                            | Accepted                                            | done (verified 2026-12-04)                 |
| [0022](./0022-offline-model.md)                             | The offline model: what queues, how conflicts resolve, how queued data is kept                               | Accepted                                            | in progress (#144 card-op slice)           |
| [0023](./0023-persisted-card-outbox.md)                     | The persisted card outbox: durable queue, one drainer, idempotent creates (amends 0006/0022)                 | Accepted                                            | in progress (card #144)                    |
| [0024](./0024-workspace-owns-entities.md)                   | The workspace owns its entities: board access requires membership                                            | Accepted; handover superseded by 0031               | done (verified 2026-12-04)                 |
| [0025](./0025-offline-conflicts-and-signout.md)             | Offline conflicts and sign-out: expected guards, idempotent replay, offline cache (amends 0022 point 2)      | Accepted                                            | in progress (card #257, server side)       |
| [0026](./0026-offline-is-read-only.md)                      | Offline is read only: the queue keeps only what was already being sent (supersedes 0022's offline authoring) | Accepted                                            | done (verified 2026-12-04)                 |
| [0027](./0027-smart-placement.md)                           | Smart Placement — the Worker runs near the database                                                          | Accepted                                            | config landed; measured post-deploy (#128) |
| [0029](./0029-untrusted-content-marking.md)                 | Untrusted-content marking for MCP tool results                                                               | Accepted                                            | done (verified 2026-12-05)                 |
| [0030](./0030-realtime-v2-design-decisions.md)              | Realtime v2 — the accepted design decisions (payload table, topics, envelope)                                | Accepted                                            | implemented (cards #280–#296)              |
| [0031](./0031-people-are-teams.md)                          | A person in a workspace is a team of one                                                                     | Accepted                                            | partial                                    |
| [0032](./0032-every-conversation-is-a-channel.md)           | Every conversation is a channel                                                                              | Accepted                                            | not started                                |
| [0033](./0033-retention-and-private-conversations.md)       | What is kept after people leave, and who may read private talk                                               | Accepted                                            | not started                                |
| [0034](./0034-one-release-after-the-redesign.md)            | One production release after P0 to P9                                                                        | Accepted                                            | not started                                |
| [0035](./0035-generated-workspace-theme.md)                 | The theme is generated from one hue per workspace                                                            | Accepted, the choice of a colour superseded by 0043 | partial                                    |
| [0036](./0036-navigation-and-app-frame.md)                  | One app frame, and the address decides what it shows                                                         | Accepted                                            | partial                                    |
| [0037](./0037-a-list-can-finish-cards.md)                   | A list can finish the cards moved into it                                                                    | Accepted                                            | done                                       |
| [0038](./0038-tracking-with-consent.md)                     | Full tracking, after people are told                                                                         | Accepted; the question superseded by 0044           | done                                       |
| [0039](./0039-a-claim-holds-against-other-agents.md)        | A claim holds against other agents                                                                           | Accepted                                            | done                                       |
| [0040](./0040-agents-read-their-own-updates.md)             | Agents read their own updates, not the person's bell                                                         | Accepted                                            | done                                       |
| [0041](./0041-older-tabs-keep-saving.md)                    | Older tabs keep saving after a release                                                                       | Accepted                                            | done                                       |
| [0042](./0042-emails-need-an-approval.md)                   | Release and policy emails go out after their own approval                                                    | Accepted                                            | done                                       |
| [0043](./0043-one-colour-butter.md)                         | Orbit has one colour                                                                                         | Accepted                                            | partial                                    |
| [0044](./0044-one-question-on-the-account.md)               | One question, saved on the account, in three countries                                                       | Accepted                                            | done (verified 2026-12-31)                 |
| [0045](./0045-the-mark-shows-state.md)                      | The mark shows what a page is doing, and an answered consent page ends                                       | Accepted                                            | done                                       |
| [0046](./0046-a-closed-country-replaces-the-app.md)         | Where Orbit is closed, the closed screen replaces the app and the server refuses its calls                   | Accepted                                            | done                                       |
| [0047](./0047-one-question-before-something-goes.md)        | One dialog asks before anything is deleted, removed, revoked, retired or signed out                          | Accepted                                            | done                                       |
| [0048](./0048-no-side-strip.md)                             | Nothing stays at the side when the left pane is closed; the trail ends in names                              | Accepted                                            | done                                       |
| [0049](./0049-a-front-page-where-orbit-is-closed.md)        | A visitor where Orbit is closed sees a front page and can say they want it                                   | Accepted                                            | done                                       |
| [0050](./0050-the-text-box-shows-its-format.md)             | The text box shows its format while you type, and still saves Markdown                                       | Accepted                                            |
| [0051](./0051-answers-quote-and-links-name.md)              | An answer points at what it answers, and an Orbit address reads as the thing it opens                        | Accepted                                            | done                                       |
| [0052](./0052-links-show-where-they-lead.md)                | A web link shows where it leads, and a Worker of its own reads the page                                      | Accepted                                            | done                                       |
| [0053](./0053-files-are-written-like-mentions.md)           | Files live in a private bucket and are written into a message like a mention                                 | Accepted                                            | done                                       |
| [0054](./0054-private-talk-is-closed-in-one-place.md)       | Private talk is closed in one place, and its people are fixed                                                | Accepted                                            | done                                       |
| [0055](./0055-the-left-pane-is-places-and-conversations.md) | The left pane is workspaces on top, and boards, channels and people below                                    | Superseded by 0060                                  | done                                       |
| [0056](./0056-agents-in-private-talk-only-when-named.md)    | An agent reads private talk only when its person ticked exactly that                                         | Accepted                                            | done                                       |
| [0057](./0057-every-notification-goes-one-way.md)           | Every notification goes one way, into one list                                                               | Accepted                                            | done                                       |
| [0058](./0058-everything-includes-private-talk.md)          | "Everything" for an agent includes private talk                                                              | Accepted                                            | done                                       |
| [0059](./0059-a-linked-message-is-shared.md)                | The link of a message shares that one message                                                                | Accepted                                            | done                                       |
| [0060](./0060-only-a-workspace-has-a-left-pane.md)          | Only a workspace has a left pane, and Orbit opens on Home                                                    | Accepted                                            | done                                       |
| [0061](./0061-one-top-bar-and-one-page-width.md)            | One top bar and one page width, so nothing jumps                                                             | Accepted                                            | done                                       |
| [0062](./0062-approved-emails-wait-in-a-queue.md)           | Approved emails wait in one queue, six hours apart                                                           | Accepted                                            | done                                       |
| [0063](./0063-a-display-name-in-analytics.md)               | Analytics shows a display name, after a yes                                                                  | Accepted                                            | done                                       |
| [0064](./0064-changed-terms-ask-in-a-popup.md)              | Changed terms ask in a small popup; the welcome page is for new people; visitors are not asked               | Accepted                                            | done                                       |
| [0065](./0065-one-bar-names-the-page.md)                    | One bar names the page: no back and forward buttons, and no second bar for a conversation                    | Accepted                                            | done                                       |

## Adding a decision

Copy [`process/templates/adr.md`](../process/templates/adr.md) to
`decisions/NNNN-<slug>.md` with the next number, add a row here in the same
PR, and, if it replaces part of an earlier ADR, set that ADR's status to
"superseded by ADR-NNNN" (only the status line changes). See
[`process/README.md`](../process/README.md) §6.
