# ADR-0030: Realtime v2 — the accepted design decisions

**Status:** Accepted · **Date:** 2026-12-05 · **RFC:** [2026-12-realtime-transport-v2.md](../rfcs/2026-12-realtime-transport-v2.md) (accepted 2026-12-05, maintainer comment on card #133) · **Implementation:** implemented — v2 is the only live path (RT01–RT16; contract card #296, 2026-12-07)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-07

## Context

The realtime-v2 RFC was accepted by the maintainer on 2026-12-05 (comment on
card #133) without the preview spike it had proposed as its acceptance gate
(D7 below). The RFC's open questions left four things to the maintainer's
discretion — the workspace revision, the payload-widening question, the
access-shaped rows, and the tag feed — and the spike question itself. Before
any trigger is written (card #280's replay source onward), the accepted
answers are recorded here so no card builds on the stale "Proposed" text.
The per-table payload rules below were checked against the five live
producers' bindings and the migrations on 2026-12-05.

## Decision

### D1 — Data topics are receive-only for browsers

The data topics `board:<id>:<v>`, `workspace:<id>:<v>` and `user:<uid>` are
**receive-only for browsers**: only database triggers send on them. Presence
and the op relay stay on their own topics (`presence-board-<id>:<v>`,
`ws-relay-<id>:<v>`), where browsers both send and receive. Concretely:
`realtime_topic_allows` (`supabase/migrations/0102_private_realtime_channels.sql:41`)
never grows a clause that admits a `board:`/`workspace:`/`user:` topic, so
the write policy (`supabase/migrations/0102_private_realtime_channels.sql:95`)
can never cover them. This is not optional.

### D2 — A payload is never wider than the table's SELECT policy

A broadcast payload carries real row content only where the topic's audience
is at least as wide as the table's SELECT policy. Where the table is
**narrower than its topic**, the trigger sends an id-only notice
`{entity, id, op}` and the client performs one targeted, RLS-scoped read of
that row (the one documented exception to the no-refetch rule, A5). The
maintainer accepted this for five tables:

- **`boards`** — id-only notices on both topics. Accepted side effect: a
  workspace member sees that a private board's id changed (not its name or
  existence on any surface the client renders).
- **`board_access`** and **`board_team_access`** — id-only notices; the
  client's handling is the visibility-shaping re-read ADR-0003 already
  allows.
- **`workspace_invites`** — id-only notices. The table's rows carry
  `email` and `token` (`supabase/migrations/0004_workspaces.sql:60-70`);
  neither is ever broadcast.
- **`notifications`** — id-only notices on the user topic; the inbox read
  (`src/lib/notifications.ts:98`, the joined display shape) is the targeted
  re-read.

Never `to_jsonb(NEW)` wholesale. Every trigger names its columns (the table
below). Soft-deleted rows ship as `op: 'delete'`.

### D3 — Yes, a workspace revision counter

A workspace revision counter is added, modelled on `board_revisions`
(`supabase/migrations/0032_board_revisions.sql`): one row per workspace,
bumped by trigger in the same transaction as the change, and carried as
`rev` on every workspace-topic event. Workspace catch-up ("changes since N")
uses it the way the board path does.

### D4 — Yes, a board change log as the replay source

The board change log is the replay source for card #280's
`changesSinceBoard(boardId, rev)`: the events table (ADR-0004,
`supabase/migrations/0075_events_table.sql`) already records every mutation
with a monotonic id, is board-scoped, and carries the detail the fold needs.
No second log is built.

### D5 — Presence and workspace-relay topics get the same versioning

Topic versions are not only for data topics. `presence-board-<id>:<v>` and
`ws-relay-<id>:<v>` version the same way: an access change that removes
someone raises the version in the same transaction (A4), the gate
(`realtime_topic_allows`) admits only the current version, and a `rotate`
notice is sent on the old topic. The tag feed's channel
(`tag-events:<workspaceId>`, `src/components/tags/tag-feed.ts:187`) does not
version — it is replaced outright by D6.

### D6 — The tag page drops its postgres_changes channel

The tag page's feed channel (`src/components/tags/tag-feed.ts:187`, bound to
`board_messages`, `card_comments`, `card_tags`) is removed in favour of an
**id-less "feed-changed" notice** on the workspace topic. The notice tells
the client its cached feed window may be stale; the client refetches the
window through the existing debounced read (`src/components/tags/tag-feed.ts:141-163`).
No feed content ever rides the workspace topic.

### D7 — The preview spike is not a gate

The maintainer accepted the RFC on 5 Dec (comment on card #133) without the
spike. The spike's remaining obligations are carried by automated tests:
revocation (topic-version rotate: a removed member receives zero events
after the commit) and reconnect catch-up (replay + `changesSinceBoard`
converge) are proven by tests, not a manual load run. The spike's other
rows (latency, message rate, trigger overhead) become post-deploy
observability checks, not acceptance gates.

### D8 — Flags stay until the contract

`rt_v2_board` and `rt_v2_workspace` (default off) stay until the contract
card #296 deletes them with the old path. Flag off is identical to today;
there is no third path.

**Outcome (card #296):** both flags are deleted from the registry (it is
empty again; a read of a removed key is a type error) and v2 is the only
browser path at every former seam. All five server producers are gone
(`boardStream`, `boardsStream`, `workspaceStream`, `notificationsStream`,
`myMembershipWatch`), with the `?rt=1` spike (`lib/rt/source.ts`,
`lib/rt/gate.ts`, `/playground/rt-spike`), `realtime-scopes.ts` and every
`postgres_changes` binding. What the server render still needs is one
value: `src/lib/boards/seed.ts` reads the snapshot once and ends (the
transport is browser-only); the dashboard's unreachable-chunk fallback
serves the same seed. `scripts/check-realtime.mjs` forbids `live()`
producers and `postgres_changes` in `src/`. The two last browser surfaces
moved onto the hub in `src/lib/rt/user-watch.ts`: the own-profile channel
(theme, name, avatar) rides one new id-only notice on `user:<uid>`
(migration 0139, entity `user_profile` — the one design addition of the
contract card), and the membership watch rides `user:<uid>` plus the
viewer's workspace topics.

### Envelope

One envelope, specified once:

```
{ entity, id, op: 'insert'|'update'|'delete', row?, patch?, rev? }
```

This matches the spike decoder's `RtEnvelope` exactly
(`src/lib/rt/envelope.ts:39-47`). One stated change: the feed-changed notice
(D6) carries **no `id`** — the decoder currently requires it
(`src/lib/rt/envelope.ts:68`), so the client-decode card makes `id` optional
for the feed entity. The entity vocabulary grows past the spike's
`RtEntity` (`src/lib/rt/envelope.ts:25-36`); the decoder's unknown-entity
rule (counted, never thrown — `src/lib/rt/envelope.ts:200`) covers the gap
until that card lands.

### The payload table

Every table the five v1 producers bound (the producers are removed — see
D8's outcome; the list below is the historical inventory), with the
columns the trigger sends. Column lists are taken from the
migrations (cited per table), not from the client's SELECTs. The five
producers (all removed by #296; paths and lines are as of 2026-12-05):

- `boardStream` — src/lib/boards/stream.ts:202; bindings at
  src/lib/boards/stream.ts:260,279,290,297,307,312,332,359,386,408,421,462,478,497
- `boardsStream` (dashboard) — src/lib/boards/stream.ts:67; bindings from
  `dashboardBindings` (src/lib/realtime-scopes.ts:81-109: boards, teams,
  board_team_access, board_access, workspace_members, team_members)
- `workspaceStream` — src/lib/workspaces/streams.ts:21; bindings at
  src/lib/workspaces/streams.ts:47,57,72,79,94,102,110,120,127
- `myMembershipWatch` — src/lib/workspaces/streams.ts:184; bindings at
  src/lib/workspaces/streams.ts:211,228,245,254
- `notificationsStream` — `src/lib/notifications.ts:207`; bindings at
  `src/lib/notifications.ts:234,257`

Full row = the trigger sends the listed columns as `row` on insert/update.
Notice = id-only, no `row`. `rev` on every board-topic event is
`board_revisions.revision` (existing trigger, `supabase/migrations/0032_board_revisions.sql`);
on every workspace-topic event it is the D3 workspace counter; user-topic
notices carry no `rev` (the targeted read is the truth).

| Table (migration)                                                                                                                                                               | Topic             | Entity              | Payload               | Columns sent                                                                                                                                   | Notes                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lists` (`supabase/migrations/0001_init.sql:128`, +description `0014`, client_op `0012`)                                                                                        | board             | `list`              | full row              | id, board_id, name, position, description, client_op, created_at                                                                               | Soft delete (`deleted_at`, `supabase/migrations/0115_delete_finished_lists.sql:31`) ships as `op:'delete'`; `deleted_at`/`deleted_by` never broadcast                                                                       |
| `cards` (`supabase/migrations/0001_init.sql:138`, +client_op `0012`, +number `0014`, +priority `0017`, +resolved_* `0059`)                                                      | board             | `card`              | full row              | id, board_id, list_id, number, title, description, position, priority, resolved_at, resolved_by, created_by, client_op, created_at, updated_at | Hard delete only (purge cascade). `priority` added per the schema (0017; amendment recorded in PR #338)                                                                                                                     |
| `card_tags` (`supabase/migrations/0019_tag_relations.sql:15`, +board_id `0095`)                                                                                                 | board             | `card_tag`          | full row              | card_id, tag_id, board_id                                                                                                                      | Composite PK; `id` is `card_id`                                                                                                                                                                                             |
| `card_assignees` (`supabase/migrations/0018_card_assignees.sql:6`, +board_id `0095`)                                                                                            | board             | `card_assignee`     | full row              | card_id, user_id, board_id, assigned_at                                                                                                        | Composite PK; `id` is `card_id`                                                                                                                                                                                             |
| `card_counters` (`supabase/migrations/0074_card_counters.sql:17`, +board_id `0095`)                                                                                             | board             | `card_counter`      | full row              | card_id, board_id, comment_count, last_comment_at                                                                                              | Trigger-maintained (ADR-0007); `id` is `card_id`                                                                                                                                                                            |
| `card_comments` (`supabase/migrations/0001_init.sql:155`, +client_op `0014`, +seq `0035`, +edited_at/deleted_at `0038`, +agent `0049`, +scope `0095`, tombstone columns `0057`) | board             | `card_comment`      | full row              | id, card_id, board_id, workspace_id, user_id, body, seq, client_op, agent, edited_at, created_at                                               | Soft delete (`deleted_at`) ships as `op:'delete'`; the tombstone columns (`deleted_at`, `deleted_by`, `deleted_as`, `deleted_as_team_id`) never broadcast                                                                   |
| `board_messages` (`supabase/migrations/0023_teams_org_numbers_workspace.sql:313`, +seq `0035`, +edited_at/deleted_at `0038`, tombstone columns `0057`)                          | board             | `board_message`     | full row              | id, board_id, workspace_id, user_id, body, seq, client_op, edited_at, created_at                                                               | Soft delete ships as `op:'delete'`; tombstone columns never broadcast                                                                                                                                                       |
| `events` (`supabase/migrations/0075_events_table.sql:21`)                                                                                                                       | board             | `event`             | full row, INSERT only | id, actor_id, kind, entity_type, entity_id, board_id, card_id, tag_ids, detail, agent, created_at                                              | Append-only log (ADR-0004); D4's replay source                                                                                                                                                                              |
| `board_revisions` (`supabase/migrations/0032_board_revisions.sql:16`)                                                                                                           | board             | `revision`          | full row              | board_id, revision                                                                                                                             | The board `rev` itself                                                                                                                                                                                                      |
| `boards` (`supabase/migrations/0001_init.sql:59`, +workspace_id `0004`, +description `0014`, +access_delegation `0021`, +client_op `0013`, +retired_* `0119`)                   | board + workspace | `board`             | **notice**            | —                                                                                                                                              | D2. Client re-reads the row RLS-scoped. The notice's key set is exactly {entity, id, op} — no rev (the card's pinned set wins over the rev-everywhere note below; amendment recorded in PR #338)                            |
| `board_access` (`supabase/migrations/0004_workspaces.sql:50`, +workspace_id `0095`)                                                                                             | board + workspace | `board_access`      | **notice**            | —                                                                                                                                              | D2; composite PK, `id` is `board_id`                                                                                                                                                                                        |
| `board_team_access` (`supabase/migrations/0023_teams_org_numbers_workspace.sql:114`, +workspace_id `0095`)                                                                      | board + workspace | `board_team_access` | **notice**            | —                                                                                                                                              | D2; composite PK, `id` is `board_id`                                                                                                                                                                                        |
| `team_members` (`supabase/migrations/0023_teams_org_numbers_workspace.sql:104`, +workspace_id `0095`)                                                                           | workspace         | `team_member`       | full row              | team_id, user_id, workspace_id, role, created_at                                                                                               | Composite PK; `id` is `team_id`. Matches the spike's `team_member` entity                                                                                                                                                   |
| `teams` (`supabase/migrations/0023_teams_org_numbers_workspace.sql:94`)                                                                                                         | workspace         | `team`              | full row              | id, workspace_id, name, description, created_at                                                                                                |                                                                                                                                                                                                                             |
| `tags` (`supabase/migrations/0019_tag_relations.sql:7`, +description `0023`)                                                                                                    | workspace         | `tag`               | full row              | id, workspace_id, name, description, created_at                                                                                                | Tags are never deleted (`supabase/migrations/0067_tags_undeletable.sql`)                                                                                                                                                    |
| `workspaces` (`supabase/migrations/0004_workspaces.sql:23`, +invite_domains `0023`, +board_creation `0024`)                                                                     | workspace         | `workspace`         | full row              | id, name, slug, owner_id, invite_domains, board_creation, created_at                                                                           | All member-visible (the SELECT policy admits members)                                                                                                                                                                       |
| `workspace_members` (`supabase/migrations/0004_workspaces.sql:33`)                                                                                                              | workspace         | `workspace_member`  | full row              | workspace_id, user_id, role, created_at                                                                                                        | Composite PK; `id` is `workspace_id`. Role changes are what `myMembershipWatch` folds today                                                                                                                                 |
| `workspace_invites` (`supabase/migrations/0004_workspaces.sql:60`)                                                                                                              | workspace         | `workspace_invite`  | **notice**            | —                                                                                                                                              | D2. `email` and `token` are never broadcast                                                                                                                                                                                 |
| `notifications` (`supabase/migrations/0020_notifications.sql:6`, +subject_id `0021`, +subject_team_id `0024`, +href `0025`, +agent `0049`)                                      | user              | `notification`      | **notice**            | —                                                                                                                                              | D2. `body`/`href`/names come from the targeted inbox read (`src/lib/notifications.ts:98`)                                                                                                                                   |
| `profiles` (`supabase/migrations/0139_rt_v2_profile_theme_notice.sql`, #296: the own-profile channel's replacement)                                                             | user              | `user_profile`      | **notice**            | —                                                                                                                                              | An id-only notice to the owner when theme, display_name, avatar_url or username changes; the owner's targeted read of their own row is the truth.                                                                           |
| `profiles` (`supabase/migrations/0001_init.sql:26`, added for member rename)                                                                                                    | workspace         | `profile`           | full row              | id, display_name, avatar_url                                                                                                                   | **Never** `email` (`0001_init.sql:28`), `username`, `theme`, `has_passkey`, `created_at`. Rides the workspace topic only — a board page's author names already come from its targeted reads, so this is no worse than today |

Every column above was read from the cited migration. No token, email or
secret-shaped column appears in any list; the two tables that hold them
(`workspace_invites.token`/`email`, `profiles.email`) are excluded by name
in the trigger's column list, not by filtering after `to_jsonb`.

### Rules this table obeys (restated, not new)

- **A2:** payload never wider than the SELECT policy; explicit column lists;
  never `to_jsonb(NEW)` wholesale; soft-deleted rows go as `delete`.
- **A3:** a failed send never fails a write (the trigger's exception guard,
  as specified in the RFC).
- **A4:** topic versions are bumped by database triggers in the same
  transaction, never by app code.
- **A5:** one fold, one entity store; a one-row change causes no refetch,
  except the id-only notices above (one targeted row read).
- **A6:** data-topic channels live only in the one transport module.

## Consequences (good, bad, and what this rules out)

- **Good:** no card can widen a payload by accident — the column list is
  reviewed here, per table, before any trigger exists. The id-only notices
  make the five narrower-than-topic tables structurally unable to leak.
- **Good:** the workspace revision (D3) gives the workspace surface the same
  drift bound the board has had since `0032`, so workspace catch-up is a
  cursor read, not a guess.
- **Bad:** the id-only notices cost one extra read per notice, and the
  accepted side effect stands: a workspace member can observe that a private
  board's id changed. The maintainer accepted this on 2026-12-05.
- **Bad:** profiles ride the workspace topic only, so a rename does not
  live-update author names on an open board page — the same behaviour the
  producers have today (none of the five binds `profiles`).
- **Ruled out:** sending `workspace_invites` rows or `profiles.email` in any
  broadcast; sending `boards` rows on the workspace topic; a browser send
  path on the data topics; an unversioned presence or relay topic; keeping
  the tag feed's own channel alongside the notice (one path only).

## Verification (how we'll know it's implemented)

- Each trigger's column list matches this table (reviewed against the
  migration citations above; a pgTAP test asserts the emitted JSON's keys
  per table).
- No data topic is admissible in `realtime_topic_allows` — the function's
  branches stay presence/relay/theme only (A1).
- Revocation and reconnect catch-up are covered by automated tests (D7):
  a removed member receives zero events after the commit; a killed socket
  converges via replay + `changesSinceBoard`.
- The workspace revision counter exists and bumps in the same transaction
  as workspace-scoped writes (D3), asserted by test.
- `id` is optional on the feed entity in `src/lib/rt/envelope.ts` (the one
  stated envelope change), and the unknown-entity count rule is intact.
- Flags `rt_v2_board` / `rt_v2_workspace` default off and flag-off behaviour
  is byte-identical to today, until #296 removes them (D8).
