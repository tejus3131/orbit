# L0 — Database

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-05  
**Describes:** target (Owns, May not, Rules, worked example) + current (Known violations)  
**Review trigger:** the L0 boundary or schema contract changes  
**Purpose:** The L0 contract: Postgres as truth and security layer.

Postgres is the truth and the security layer. Everything downstream is a
projection of it.

## Owns

- Tables, indexes, constraints
- RLS policies (the only security gate — web, MCP, and direct SQL all pass
  through them)
- Triggers: `board_revisions` bumps, event logging, counter maintenance,
  backstop guards
- The `events` log (ADR-4) — one vocabulary, `{id, name}` snapshots in
  `detail`
- Per-op domain functions (ADR-5) — the single write path

## May not

- Know the app: no UI concepts, no view shapes, no "what the board page
  shows". A domain function validates and writes; it does not assemble
  views.
- Contain business logic duplicated elsewhere: if a mutation rule exists in
  TS and in SQL, the SQL one wins and the TS one is a thin caller.

## Rules

1. **Migrations are the only schema path** (ADR-12). Numbered, one concern
   each, design notes in the header. Never edit a merged migration.
2. **Every table gets RLS in the same migration that creates it.** A table
   without RLS is a deploy blocker.
3. **Cursors live here** (performance-rules 2): revisions and sequence
   numbers are bumped by triggers, in the same transaction as the change.
4. **Events are written by the mutation, not derived later.** A per-op
   function logs its event in the same transaction. Display snapshots
   (`{id, name}`) are captured at write time — history must render even if
   the entity is gone (the 0058 lesson, the Jira lesson).
5. **Counters are rows, not aggregates** (ADR-7): comment counts and similar
   stats are maintained by triggers, never computed per read.
6. **`security definer` needs a comment explaining why** it isn't
   `security invoker` — and a `set search_path`.
7. **Deploy order is schema-first** (ADR-14): code that needs a column
   ships with the migration, never before it. Code tolerates the
   pre-migration state only inside an explicitly commented window (the
   0032 fallback pattern).
8. **The MCP per-op contract** (ADR-5; migrations 0080–0084): every op
   is `mcp_<op>(p_user_id, p_arg, p_scope, p_ws_ops) → jsonb` —
   SECURITY INVOKER, running under the CALLER's RLS context (mcp_exec
   impersonates the PAT user before dispatch; PostgREST gives the web
   its own JWT), with `mcp_caller_ok` pinning the acting user to the JWT
   subject and agent provenance inherited from the transaction (set by
   mcp_exec, absent for web calls). Grants are explicit: authenticated +
   service_role only — PUBLIC and anon are revoked, and `mcp_exec`
   itself stays service_role-only because it trusts `p_user_id`. A new
   op is one small migration (the function) plus one dispatch line in
   `mcp_exec`. Note the corollary: a service-role script calling a
   per-op function DIRECTLY is rejected by the caller guard (service
   role carries no JWT claims) — admin scripts go through `mcp_exec`,
   or set `request.jwt.claims` themselves.
9. **A board's and a team's workspace never changes** (0092). Triggers
   refuse the update for every writer, because access under both is derived
   from `workspace_id`. Moving one needs its own migration with its own
   authorization.
10. **A board's creator pointer moves only through the departed-member
    handover, and `boards.access_delegation` is a workspace owner/admin
    setting** (0093, latest in 0112). The `owner_id` trigger binds
    every writer, like the workspace rule: no surface reassigns a
    board. The one allowance is the handover (ADR-0024): when a
    membership ends, `clear_departed_member_access` moves the boards
    the person created to the workspace's owner — inside its flag
    window, as the role that owns the handover function, so a
    client-set flag opens nothing. The pointer is provenance
    (`ON DELETE SET NULL` off profiles, 0112): account deletion keeps
    the boards. The `access_delegation` trigger requires the
    acting user (the JWT subject — web and MCP both carry one) to be a
    workspace owner or admin; a maintenance role with no acting user
    keeps its write, because the rule is about who is acting and the
    pgTAP fixtures rely on that.
11. **Columns that place a row do not change** (0105). `lists.board_id`,
    `board_messages.board_id`, `card_comments.card_id` and
    `tags.workspace_id` are fixed for every writer by triggers. The
    workspace owner tier (`workspace_members`) and `workspaces.owner_id`
    are managed by a workspace owner: the creator takes the first owner
    seat, anyone may leave, and a role with no acting user keeps its
    write.
12. **Destructive changes are expand/contract and say so** (#158). A
    migration that drops or renames a table or column, changes a
    column's type, or truncates data is the **contract** half of an
    expand/contract pair: expand first (new shape, dual writes,
    backfill), deploy and drain, then the contract migration removes
    the old shape. The migration must carry a marker comment explaining
    the step — `-- expand-contract: <reason>` — which is what the
    pr-intel migration guard looks for in every migration a PR adds
    (`scripts/check-migrations.mjs`; merged history is never
    re-checked). Dropping or renaming a function, policy, trigger,
    index, view or constraint is not destructive here: those are
    re-creatable and carry no data.

## Declarative function changes (card #158)

A per-op function's SQL lives in `supabase/schemas/functions/` — the
source of truth for that function (body, SECURITY DEFINER contract
comments, grants). The migration that ships is GENERATED from the file,
not hand-copied, so a function change is written and reviewed as the
small declarative diff it is:

1. Edit `supabase/schemas/functions/<name>.sql` (`create or replace
   function`, the contract comments, the grants).
2. Generate the migration — it takes the next free number, header plus
   the file verbatim, and refuses to overwrite:
   `node scripts/gen-migration.mjs supabase/schemas/functions/<name>.sql <slug>`
   (`scripts/gen-migration.mjs`). A later change to the same function is
   a NEW migration — merged history is never edited (rule 1).
3. Round-trip proof (the local stack): apply the migrations, re-apply
   the declarative file, and the differ must find nothing to do:
   ```sh
   supabase db reset
   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
     -v ON_ERROR_STOP=1 -f supabase/schemas/functions/<name>.sql
   supabase db diff -f roundtrip_check   # "No changes found" — or the
                                         # migration drifted from the file
   ```
   A non-empty diff means the migration and the source of truth
   disagree — delete the emitted `roundtrip_check` migration and fix
   the drift before pushing.

The migration stays the only deploy path (rule 1); the declarative file
is where the NEXT change is written, not a parallel truth. The
effective-schema review report for migration PRs is `pnpm db:schema-diff`
(`scripts/schema-diff.mjs`).

## Known violations

_Describes: current. Verified against the code on 2026-12-01._ The
sections above are the **target** contract. This table lists where today's
code breaks it, and the board card that fixes each one. A PR must not add
a row here. A PR that fixes one removes its row.

| Violation | Path | Fixing card |
| --- | --- | --- |
| Mutation logic lives in TypeScript, not in per-op functions: web server fns validate and write tables directly ("May not: contain business logic duplicated elsewhere"). | `src/lib/boards/cards.ts` (`updateCard`), `src/lib/workspaces/` | #129–#132 |
| Web mutations log their events in a separate request (`log_event` RPC after the write), not in the same transaction as the change (rule 4). | `src/lib/boards/cards.ts` (`logCardEvent`, called from `updateCard`) | #129–#132 |

## Schema awaiting a decision

_Describes: current._ `card_attachments` (migration 0001, RLS re-cut in
0004) and its private `card-attachments` storage bucket exist in the
schema but no code uses them (audit A-53). Decision (card #164): **kept
until the P8 files RFC decides between reuse and removal.** Dropping the
table first would force that RFC to re-create the table, its policies
and the bucket if it chooses reuse, so removal waits for the decision.
In the meantime nothing builds on it, and it is not a Known violation —
dead schema breaks no rule above; the RFC closes the question either
way.

## Worked example — adding a mutation (target: after Phase 5)

`update_tag` becomes a domain function: validate (name ≤ 24, lowercased),
update the row, log the `events` row with the old/new name snapshot, bump
the workspace revision. The web server fn and the MCP op both call it.
Neither contains validation logic.
