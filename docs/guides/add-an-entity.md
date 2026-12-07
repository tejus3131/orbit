# Add an entity

**Type:** Guide
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-07
**Describes:** current
**Purpose:** The steps for adding a new kind of thing (a table) to Orbit: migration, RLS, revision and events wiring, realtime, the client store, and the cache, as the code does it today.

Read first: [L0 database](../architecture/layers/l0-database.md),
[L2 store](../architecture/layers/l2-store.md), and [ui-data.md](../architecture/ui-data.md) →
"Adding an entity to the store". Those docs describe the **target** (a
normalized store for every entity, `type:id` cache keys, typed row
events). This guide describes **what the code does today** and marks each
place where the two differ with **Today vs target**.

A new table is also an RFC trigger (`docs/process/README.md` §6: "any new
table"). Write the RFC before the migration.

---

## 1. Migration: the table

Create `supabase/migrations/NNNN_<name>.sql`, using the next free number.
Never edit an existing migration. The migration guard in
`.github/workflows/pr-intel.yml` fails the PR if you do.

Model it on `supabase/migrations/0074_card_counters.sql` (a recent,
complete example):

```sql
create table public.widgets (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.boards (id) on delete cascade,
  -- card-scoped? add card_id uuid references public.cards (id) on delete cascade
  name text not null check (char_length(name) between 1 and 200),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index widgets_board_idx on public.widgets (board_id);
```

Rules this codebase follows:

- **Scope columns.** Carry `board_id` (or `card_id`, or `workspace_id`)
  so RLS and realtime filters have something to key on. Card-side tables
  that only carry `card_id` can't be filtered by board natively; since #296 their triggers
  broadcast on the board topic instead (0131/0133), so the filter problem
  no longer exists — but the denormalized `board_id` still keeps the payload
  routable.
- **Deletion policy.** Decide whether rows can be deleted. Orbit keeps a
  "time capsule": cards and tags can't be deleted except through
  `orbit.purge`-gated paths (`guard_card_delete`, `guard_tag_delete`,
  latest definitions in `0085_rebrand_orbit.sql`). Lists are the one
  soft-delete (`0115`, card #268): a list with no open cards is marked
  (`deleted_at`/`deleted_by`) and hidden by the SELECT policy — its
  resolved cards keep the row, so `cards.list_id`'s cascade never fires —
  and the hard row-delete refuses while an open card remains, stepping
  aside once every card is resolved (`guard_list_delete`, latest
  definition `0126_list_delete_guard_open_cards.sql`; `orbit.purge`
  stands it down). If
  history will reference the entity by id, copy one of those patterns.
- **Expand only.** The table, and any columns you add to existing tables,
  must be additive so a code revert stays safe. See
  `docs/runbooks/rollback.md` §4 on PR #114 (open on `preview`).
- **Write a guard note** in the PR: why the migration is safe and what it
  does to existing rows (`.github/pull_request_template.md`).

## 2. RLS: the only gate

RLS is the only security layer (AGENTS.md → Stack). Every table gets
`enable row level security` and explicit policies. Reuse the access
helpers instead of re-deriving membership:

| Helper                                        | Returns                                   |
| --------------------------------------------- | ----------------------------------------- |
| `public.user_board_access(board_id)`          | `'edit'`, `'view'`, or null (no access)   |
| `public.user_is_workspace_admin_of_board(id)` | owner/admin of the board's workspace      |
| `public.user_is_team_admin_on_board(id)`      | team admin with a team grant on the board |

```sql
alter table public.widgets enable row level security;

create policy widgets_select on public.widgets
  for select using (public.user_board_access(board_id) is not null);

create policy widgets_insert on public.widgets
  for insert with check (public.user_board_access(board_id) = 'edit');

create policy widgets_update on public.widgets
  for update using (public.user_board_access(board_id) = 'edit');

revoke insert, update, delete on public.widgets from anon;
```

Patterns already in use:

- **Readable where the parent is readable.** The `card_counters` /
  `events` policies (`0074`, `0075`) use
  `exists (select 1 from cards c where c.id = card_id and user_board_access(c.board_id) is not null)`.
- **Trigger-only writes.** Some tables have no insert or update policy
  at all, and a `SECURITY DEFINER` trigger maintains them (`card_counters`,
  `board_revisions`). Use this when viewers can cause the row but mustn't
  write it.
- **View access is read-only.** Writes must need `'edit'`. The MCP layer
  turns RLS-dropped writes into a readable error with
  `public.mcp_write_error(board_id, '<What>')` (`0053_readonly_clarity.sql`).

There are no RLS tests in the repo today (audit A-28; another agent is
building a pgTAP harness). Until it lands, prove the policies by hand
against `supabase start && supabase db reset`, as a viewer, an editor, a
non-member, and anon, and paste the results in the PR.

## 3. Revision bump, events, provenance

### Board revision (needed if the entity is on a board)

`board_revisions` is the per-board cursor that the board poll and the
cache compare (`0032_board_revisions.sql`). Its trigger function
`public.bump_board_revision()` resolves the board from `board_id`, or via
the card for card-side tables. A card-side table needs a `when` arm in
that function. Attach it:

```sql
create trigger board_revisions_widgets
  after insert or update or delete on public.widgets
  for each row execute function public.bump_board_revision();
```

Without this, `getBoardRevision` (`src/lib/boards/read.ts`) reports "unchanged"
and the board route's revision-gated poll re-serves its cached snapshot
(`src/components/board/route/create-board-sync.ts`, `refresh`), so the change only appears
when realtime delivers it.

### Timeline events

`public.events` is the single event log (ADR-4, `0075_events_table.sql`).
Writes go through `public.log_event` with the arguments
`p_actor_id, p_kind, p_entity_type, p_entity_id, p_board_id, p_card_id, p_detail`
(latest definition in
`0079_event_tag_ids_trigger.sql`). It's `SECURITY INVOKER`, so the
`events_insert` policy is the gate. Store `{id, name}` snapshots in
`detail` so history still renders after the entity changes (the 0058
lesson). `tag_ids` is derived by the `derive_event_tag_ids` trigger, so
never set it yourself.

- Web path: call it like `logCardEvent` in `src/lib/boards/events.ts`
  (`supabase.rpc('log_event', …)`).
- MCP path: `perform public.log_event(...)` inside the op (see
  `update_card` in `mcp_exec`, `0085_rebrand_orbit.sql`).

### Agent provenance

If agents can create the row and the UI should show "by an agent", add an
`agent boolean not null default false` column and bind the provenance
trigger:

```sql
create trigger widgets_agent
  before insert on public.widgets
  for each row execute function public.orbit_mark_agent_origin();
```

`mcp_exec` sets the transaction-local GUC `orbit.agent = 'true'`, and the
trigger stamps `NEW.agent` (`0085_rebrand_orbit.sql` §1). Web writes never
set the GUC.

## 4. Realtime

Add the table to the publication if any live surface must react to it:

```sql
alter publication supabase_realtime add table public.widgets;
```

Then bind it in the server-side `live()` producer that owns the surface.
See [add-a-realtime-event.md](./add-a-realtime-event.md). A table missing
from the publication doesn't fail the subscribe: it shows up only as a
`system` error after the join (a v1 `postgres_changes` lesson; v2 has no
publication binding to forget — the trigger is the binding).

**Today vs target:** ADR-3 targets typed broadcast events on one board
topic and one workspace topic. Today every live surface is
`postgres_changes` bound in a server `live()` generator, which re-reads or
folds (audit A-36).

## 5. Types

`src/types/database.generated.ts` is **generated** (`pnpm db:types`,
card #155) — never hand-edit it. With the local stack running,
`pnpm dev:reset && pnpm db:types` regenerates it from this branch's
migrations; commit the regenerated file with the entity's change. The
request-scoped client (`createSupabaseRequestClient`,
`src/server/supabase.ts`) then type-checks your queries — jsonb columns
come back as `Json`, so narrow them with a runtime guard, not a cast.
CI's `server` job regenerates after `db reset` and fails the PR on any
drift (`pnpm db:types:check`). `pnpm typecheck` must stay clean.

## 6. Server reads and the snapshot

Reads run in server functions with `'use server'` through
`createSupabaseRequestClient()`, under the caller's JWT, so RLS applies
(`src/lib/boards/index.ts` header). For a board-scoped entity, add it to the
snapshot the board stream yields:

- `BoardSnapshot` type in `src/lib/boards/types.ts` and `snapshot()` in
  `src/lib/boards/read.ts` (five parallel queries today, including the `cards` select with embedded
  `card_tags` and `card_counters`)
- the fold (`src/lib/board-fold.ts`), if row events for it should apply
  in memory instead of forcing a card re-fetch or a re-snapshot
- `mergeBoardSnapshot` / `clone` in `src/lib/sync/board.ts` if it's a new
  top-level array

## 7. The client store

**Today vs target:** the L2 entity store (`src/lib/entity-store.ts`)
holds **only tags and `card_tags` join rows** (its header: "Scope of
Phase 1"). Every other entity still lives inside the view-shaped
snapshots the engines hold (`BoardSnapshot`, `WorkspaceDetail`). The
target is one store for every entity (L2 → Owns).

If your entity is a shared vocabulary whose name shows on many surfaces
(the canonical test), put it in the store the way tags are:

1. **State entry** keyed by id in `State`, plus any scope index (like
   `workspaceTagIds`). Store ids in the index, not row copies.
2. **Identity-stable write**: compare with the existing row and write
   only changed rows (`writeTags`). This keeps selectors from re-running
   on every poll.
3. **Ingest sites**: extend `ingestBoardSnapshot` and/or
   `ingestWorkspaceDetail`. Engines call these from their `ingest`
   option on every durable emission (`createEngine` in `src/lib/sync/engine.ts`,
   and the `ingest` closures in `src/components/board/route/create-board-sync.ts`
   and `create-workspace-sync.ts`). Nothing
   else writes the store (L2 rule 2).
4. **Selectors**: `xById` and the scoped list, sorted at read time.
5. **`clear()`**: reset your state. `App.tsx` clears the store when the
   signed-in user changes.
6. Views read through `useEntities()`, never a props-threaded slice
   (ui-data.md rule 1).

Otherwise, extend the snapshot type and read it from the engine's
`view()`. That's the honest current pattern for card-shaped data, and
it's what L2 is meant to retire.

## 8. Cache key

The IndexedDB cache is `src/lib/cache.ts` (300 entries, 7-day TTL, LRU,
user-scoped through `cacheSetUser`).

**Today vs target:** keys are **view-shaped**: `board:${id}`,
`ws-detail:${id}`, and more (audit A-38). Only tags are per-entity
(`tag:${id}`, written by `writeTags`). The target is `type:id` for every
entity (L2 rule 5).

- If the entity rides an existing snapshot, it's cached with that
  snapshot. Nothing to add, but check the snapshot stays bounded
  (performance-rules 11).
- If you put it in the entity store, write through with
  `cachePut(\`<type>:${id}\`, row)`for changed rows only, as`writeTags`
  does.
- If you change a cached shape incompatibly, bump `VERSION` in
  `cache.ts`. That wipes every entry on upgrade.

## 9. Surfaces and proof

Convert the views that show the entity (ui-data.md rules 1–4), then run
the canonical test by hand. Rename the entity in one tab, and every
surface in every tab updates in one frame with no refetch. If agents
should touch it, continue with
[add-a-mutation-or-mcp-op.md](./add-a-mutation-or-mcp-op.md).

## Checklist

- [ ] RFC written (new table)
- [ ] Migration: new file, additive, scope column(s), indexes, guard note in the PR
- [ ] RLS enabled; select/insert/update/delete policies via `user_board_access` & friends; anon revoked
- [ ] Policies proven by hand as viewer / editor / non-member / anon (no pgTAP yet)
- [ ] `bump_board_revision` trigger attached (board-scoped), with a `when` arm for card-side tables
- [ ] Mutations log through `log_event` with `{id, name}` snapshots in `detail`
- [ ] `agent` column + `orbit_mark_agent_origin` trigger if agents can create it
- [ ] Added to `supabase_realtime` and bound in the owning `live()` producer
- [ ] `src/types/database.generated.ts` regenerated (`pnpm db:types`); `pnpm typecheck` clean
- [ ] Snapshot / fold / merge updated, or entity-store entry + ingest + selectors + `clear()`
- [ ] Cache: rides a snapshot key, or `type:id` write-through; `VERSION` bumped if a shape broke
- [ ] Canonical test run by hand and described in the PR
