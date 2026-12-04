# L4 — Domain

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-01  
**Describes:** target (Owns, May not, Rules, worked example) + current (Known violations)  
**Review trigger:** the server API surface or domain split changes  
**Purpose:** The L4 contract: thin server functions over L0 domain logic.

Server functions: the app's API surface. Thin, domain-split, calling L0's
domain functions.

## Owns

- Server functions (`'use server'`): reads through `query()`, live
  producers through `live()`
- Validation of caller input (ids, text bounds) before calling L0
- Friendly errors (`friendlyError`) — the user-facing message contract
- The error catalogue mapping: DB failures cross as typed codes
  (`ORB_<CODE>`, docs/standards/errors.md) — server fns rethrow them
  through `orbitFromPostgrest` (safe, human text attached), never by
  string-matching the message or marking a raw `.message` safe
- Notification fan-out orchestration (mentions parsing, access checks)
- Perf marks on read paths (`SLOW_READ_MS` server warnings)

## May not

- Know views: no assembling page-shaped payloads, no embedding display
  names where an id + store lookup suffices (embedded name copies are the
  anti-pattern this architecture retires everywhere).
- Contain mutation logic: validation + orchestration only; the write and
  its event logging live in L0's per-op functions (ADR-5).
- Grow unbounded files: domain reads and mutations split by concern as
  they grow. A module over 1,000 lines is a review blocker — enforced
  by CI (`scripts/check-file-sizes.mjs`, part of `pnpm lint`, card
  #137): routes ≤ 300, modules ≤ 1,000, today's offenders in a shrinking
  allow-list.

## Rules

1. **Reads run under the caller's JWT** — `createSupabaseRequestClient()`
   always; the service client is administrative-only (signed URLs), never
   for anything user-shaped (the existing rule, kept). Session checks go
   through the two gates in `src/lib/require-user.ts` (#127): everyday
   actions verify the access token locally (`requireUser` →
   `auth.getClaims()` — signature + expiry against the cached JWKS, no
   Auth round trip; a revoked session stays readable until its token
   expires, the accepted up-to-1-hour window); sensitive actions —
   account deletion and export, workspace membership/role/ownership,
   team membership (including creating, deleting and reinstating a
   team), permanent deletion of a board or workspace, invites and
   join/domain settings, board access grants and requests, agent
   connections, profile security — ask Supabase Auth (`requireFreshUser` → `auth.getUser()`), so a
   revoked session is refused at once. No other direct
   `.auth.getUser()`/`.auth.getClaims()` in `src`:
   `scripts/check-auth-guards.mjs` (part of `pnpm lint`) enforces the
   allow-list.
2. **One write path**: a mutation server fn calls the same per-op DB
   function the MCP op calls. Duplication between web and MCP is a bug.
3. **Producers are scoped and few** (L1's contract): a new `live()`
   producer needs an ADR. The target shape is one board + one workspace
   producer per viewer.
4. **Session before subscribe** in every producer (the boardStream
   lesson).
5. **Failures never break the write that caused them** (notify's rule) —
   but they log loudly.
6. **Every read path carries a perf mark** with a budget line
   (performance-rules 5).
7. **Domain failures carry catalogue codes** (docs/standards/errors.md):
   a server fn maps an RPC failure through `orbitFromPostgrest` or
   falls back to literal copy — it never matches the DB's message text
   (the text is the DETAIL, not the signal; `scripts/check-errors.mjs`
   blocks the raw `.message` leak).

## Known violations

_Describes: current. Verified against the code on 2026-12-01._ The
sections above are the **target** contract. This table lists where today's
code breaks it, and the board card that fixes each one. A PR must not add
a row here. A PR that fixes one removes its row.

| Violation | Path | Fixing card |
| --- | --- | --- |
| Web writes don't go through per-op functions (rule 2, "May not: contain mutation logic"): `createWorkspace` (two-step bootstrap — the workspace row, then the owner membership) and `inviteMember` (Resend email side-effect) still write tables directly; every other card, board, list, tag, access, comment, chat, team, status, profile, workspace and member write goes through the per-op functions under the caller's JWT (#129–#132). `scripts/check-write-path.mjs` (part of `pnpm lint`) fails a PR that adds a new direct write outside its allow-listed exceptions. | `src/lib/workspaces/settings.ts` (`createWorkspace`), `src/lib/workspaces/invites.ts` (`inviteMember`) | #132 |
| More producers per viewer than the target of one board + one workspace producer (rule 3): a board viewer holds three (`boardStream`, `workspaceStream`, `notificationsStream`). | `src/lib/boards/stream.ts`, `src/lib/workspaces/streams.ts:20`, `src/lib/notifications.ts:109` | #133 |
| Page-shaped payloads with embedded display names ("May not"): `BoardSnapshot` cards carry their tags' names, and `WorkspaceDetail` is a page-shaped bundle. | `src/lib/boards/read.ts` (`snapshot()`), `src/lib/workspaces/queries.ts` (`loadWorkspaceDetail`) | #134 |

## Worked example — `updateTag` (target: after Phase 5)

The server fn validates the id and text bounds, calls
`update_tag(...)` (L0), returns `{name, description}`. The L0 function
wrote the row, logged the event, bumped the revision. The realtime event
carries the change to every viewer. The server fn is ~15 lines.
