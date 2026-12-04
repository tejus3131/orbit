# ADR-0021: A workspace created through a scoped MCP connection joins that connection's scope

**Status:** Accepted · **Date:** 2026-12-04 · **RFC:** none (maintainer decision, card #112) · **Implementation:** done (verified 2026-12-04)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-04

## Context

A connection's `workspace_ops` is fixed at consent time. That is the
right default — the user picks the boundary, the boundary holds — but
it breaks one flow: `create_workspace` through a scoped connection.
The op is granted by the account (`*`) bucket, so the call succeeds and
returns an id, but the new workspace is in no bucket: `list_workspaces`
hides it, and every follow-up op fails with `ORB_OUT_OF_SCOPE`. The
agent has to stop and ask the human to re-grant a workspace that did
not exist when the human picked the scope — a dead end the human
cannot fix without re-consenting.

Legacy tokens are unaffected by construction: unrestricted ones
already see every workspace they create, and workspace-scoped ones are
refused outright.

## Decision

The maintainer decided on 2026-12-04:

1. **The new workspace joins the creating connection's scope** — the
   one whose token made the call (`mcp_exec` now threads `p_token_id`),
   not the user's other connections.
2. **With all workspace permissions.** The user is the new workspace's
   owner, so the auto-grant is exactly what they could grant themselves
   on the connection page (`orb_workspace_ops_all()` = the taxonomy's
   full workspace grant, parity-pinned to
   `src/lib/mcp-permissions.ts`).
3. **The result says so and links to the controls**: the
   `create_workspace` result names the connection, links to its page
   (`/connection/<id>`) where the user can restrict it, and states that
   the connection now has full access to the new workspace.
4. **The scope change is recorded** — one append-only
   `api_token_events` row per grown token, owner-readable only.
5. **Nothing else softens.** A connection without the account
   `create_workspace` grant (read-only, account-restricted) is still
   refused; legacy workspace-scoped connections are still refused; no
   other scope widens (existing buckets merge, never replace); and a
   direct per-op call with no connection (the web shape) grows
   nothing.

## Consequences (good, bad, and what this rules out)

- **Good:** the create → list → build → invite flow works on one
  connection with no re-consent, and the audit row answers "when did
  this connection get that workspace" after the fact.
- **Good:** the grant direction is fail-closed — a taxonomy op added
  later is absent from the SQL constant until the parity test forces
  the update, so the auto-grant can lag but never exceed the taxonomy.
- **Bad:** a connection the user gave narrow workspace scopes to gains
  a full bucket the moment it creates a workspace. That is the price of
  the flow working at all; the result text and the connection page
  keep the user in control, and the next role-change recap re-caps the
  bucket like any other.
- **Ruled out:** letting a connection gain a workspace it did not
  create, letting one connection's create grow another connection,
  growing the account (`*`) bucket, and changing legacy token rules.

## Verification (how we'll know it's implemented: test, metric, query)

- `supabase/tests/14_created_workspace_scope.test.sql` (pgTAP): the
  create → `list_workspaces` → `create_board` → `invite_member`
  contract on one connection; the creating connection's bucket equals
  `orb_workspace_ops_all()` and every other bucket is byte-identical;
  another connection of the same user gains nothing; read-only,
  account-restricted and legacy-scoped connections are still refused
  with `ORB_OUT_OF_SCOPE`; the `ORB_FORBIDDEN` role gate stays
  distinct; and the `api_token_events` audit row is asserted, including
  that no other connection has one.
- `src/lib/mcp-permissions.test.ts` pins
  `public.orb_workspace_ops_all()` (migration 0100) to the taxonomy's
  full workspace grant.
- The feature spec
  (`docs/product/features/mcp-connections-and-permissions.md`) carries
  the rule and its Known gaps entry is resolved.
