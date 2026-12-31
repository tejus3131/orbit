# Rollback

**Type:** Runbook
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-01
**Describes:** current
**Purpose:** How to undo a bad release of the Worker, the MCP edge function, or the database, and the migration policy that keeps a code revert safe.

A release has four legs, deployed in this order by
`.github/workflows/deploy-preview.yml` (push to `preview`) and
`.github/workflows/deploy-prod.yml` (push to `main`): **links Worker →
migrations → MCP edge function → Worker** ([ci-cd.md](ci-cd.md) W2/W3, ADR-14).
They roll back differently:

| Leg                   | What ships                                              | How it rolls back                                                                       |
| --------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Worker                | `pnpm build` + `pnpm exec wrangler deploy`              | Revert PR (normal), or a Cloudflare version rollback (emergency)                        |
| Links Worker          | `wrangler deploy --config workers/links/wrangler.jsonc` | Like the Worker. When it is down, links show without a preview and nothing else changes |
| MCP edge function     | `supabase functions deploy mcp --no-verify-jwt --yes`   | Revert PR (normal), or redeploy an older commit by hand (emergency)                     |
| Database (migrations) | `supabase db push --remote=<pooler url> --yes`          | **Never backwards.** Write a new forward migration.                                     |

Rule of thumb: **code rolls back, schema rolls forward.**

---

## 1. Find what shipped

Every successful deploy writes a tag and a GitHub Release
(`preview-rN` / `release-rN`, N = workflow run number) whose notes list
the legs deployed and the PRs merged since the previous release of that
environment. A failed deploy writes no tag. See ci-cd.md → Releases.

```bash
gh release list --limit 10                     # newest first
gh release view release-r<N>                   # legs + PR list
git log --oneline release-r<N-1>..release-r<N>  # the commits in it (tags may be sparse)
```

The Environments tab in GitHub (`preview`, `production`) is the same
history as Deployment records.

## 2. Normal path: revert through a PR

`preview` and `main` are PR-only (ci-cd.md → Branch flow). A rollback is a
revert PR, and the path-based deploy redeploys whichever legs the revert
touched (the deploy diffs against the last successful tag, so a revert
of `src/**` redeploys the Worker; a revert of `supabase/functions/**`
redeploys the MCP function).

### Preview

Feature PRs land on `preview` as **squash** commits.

```bash
git fetch origin
git switch -c fix/revert-<pr> origin/preview
git revert <squash-sha>            # one commit = one PR
# if the PR added a migration, see "PRs that include a migration" below
git push -u origin fix/revert-<pr>
gh pr create --base preview --title "revert: <original title> (#<card>)"
```

On merge, `deploy-preview` ships the reverted legs and tags a new
`preview-rN`.

### Production

Release PRs (`preview` → `main`) land as **merge commits** (ci-cd.md →
Releases), so main has one commit per release.

Preferred: revert on `preview` first (above), check it on preview, then
open the normal release PR `preview` → `main`. This keeps `preview` and
`main` on one history.

If prod is broken and preview has moved on with unrelated work you don't
want to ship yet, revert the release merge commit on a branch cut from
`main`:

```bash
git switch -c fix/revert-release-r<N> origin/main
git revert -m 1 <release-merge-sha>
gh pr create --base main
```

The `production` environment approval still gates the deploy. Afterwards,
absorb `main` into `preview` with a **merge commit** (never squash —
AGENTS.md → Workflow rules), or the next release will re-ship the
reverted change.

### PRs that include a migration

The migration guard in `.github/workflows/pr-intel.yml` fails any PR that
**modifies or deletes** an existing file in `supabase/migrations/`. A
plain `git revert` of a PR that added a migration deletes that file, so
the revert PR will fail the guard. That's the correct outcome: the
migration has already run on preview (and maybe prod), and deleting the
file would desync every database that applied it.

Restore the migration file in the revert, keep it, and handle the schema
with a forward migration if it needs undoing:

```bash
git revert --no-commit <squash-sha>
git checkout <squash-sha> -- supabase/migrations/<NNNN>_<name>.sql
git commit
```

Then follow section 3.

## 3. The database: forward-only

Migrations in `supabase/migrations/` are append-only. The guard enforces
this, and `supabase db push` applies only migrations missing from the
remote history table, so an edited file would never re-run anyway.
**There is no down-migration in this repo.** To undo a schema change:

1. Write a new migration `NNNN_revert_<what>.sql` (next free number) that
   puts the schema back. For a function, that means `create or replace`
   with the previous body. Copy it from the last migration that defined
   it (`grep -l "function public.<name>" supabase/migrations/*.sql | tail -1`).
2. Make sure the new migration won't destroy data written since the bad
   release (see section 4).
3. Run `supabase db reset` locally. It replays every migration, including
   yours.
4. Ship it through a normal PR. `deploy-*` runs `db push`, which applies it.

### Watch out: "the last definition wins"

Postgres functions here are redefined wholesale (`create or replace`) by
many migrations. A migration that copies an **old** body back in silently
undoes every later change to that function. This has happened already:
`supabase/migrations/0085_rebrand_orbit.sql` redefines `mcp_exec` with
the pre-0080 inline body (every op branch inline) and replaces the thin
dispatcher from `0083_mcp_read_ops_thin_dispatcher.sql`. When you write a
revert migration, diff your function body against the **latest**
definition, not the one you remember.

## 4. The policy that makes code reverts safe: expand → migrate → contract

A code revert is only safe if the old code still runs against the new
schema. That holds when every schema change ships in three steps, each a
separate release:

| Step         | Schema change                                                                | Code                                        | Revertable?                                                                            |
| ------------ | ---------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------- |
| **Expand**   | Additive only: new nullable column / new table / new function / new overload | Old code unchanged; it ignores the addition | Yes. Old code never sees it                                                            |
| **Migrate**  | Backfill (in a migration) and dual-write                                     | New code reads the new shape, writes both   | Yes. Old code still has its columns                                                    |
| **Contract** | Drop the old column / function / policy                                      | Nothing reads the old shape any more        | Only after the migrate step has been live long enough that you'll never revert past it |

Rules:

- **Never** rename or drop a column, table, function, or function
  signature in the same release that stops using it.
- A new `NOT NULL` column gets a default or a backfill in the expand step.
- Changing an RPC signature means adding a new function (or overload) and
  retiring the old one in a later contract release. The MCP edge function
  calls `mcp_exec(p_user_id, p_op, p_arg, p_workspace_ids, p_ws_ops)` by
  name (`supabase/functions/mcp/http.ts`). If you change that signature,
  an older function deploy breaks.
- RLS policy changes are schema changes. Tightening a policy is the
  contract step for whatever relied on it.

The release PR's _Risks & rollout_ section
(`.github/pull_request_template.md`) should say which step a migration is
in.

## 5. Emergency procedure (prod is down or leaking data)

All provider-side steps are **maintainer-run**. They need Cloudflare or
Supabase credentials, and agents don't hold those.

1. **Declare it.** Open an incident ([incident.md](./incident.md)) and
   note the start time in UTC.
2. **Find the bad release** (section 1). Check which legs it deployed.
3. **Worker:** roll back to the previous Worker version from the
   Cloudflare dashboard (Workers & Pages → `orbit` → Deployments → pick
   the previous version → Rollback), or run `wrangler rollback` locally
   with the maintainer's credentials. This is instant and needs no
   build. (Check the dashboard for how far back versions go.) Remember
   `wrangler deploy` ships the **last build** (AGENTS.md → Gotchas), so
   never "fix" prod by deploying a local `dist/`.
4. **MCP edge function:** there's no CI path for redeploying an old
   version. Redeploy from the last good commit by hand:

   ```bash
   git switch --detach release-r<last-good>
   # same flags as the deploy-prod.yml leg (Supabase CLI 3.4.0)
   supabase functions deploy mcp --no-verify-jwt --remote=<prod ref> --yes
   ```

   The project ref is the `SUPABASE_PROJECT_REF` variable on the
   `production` environment. Function secrets (`APP_ORIGIN`,
   `MCP_PUBLIC_URL`, `POSTHOG_*`, `APP_ENV`) live in the Supabase
   project and don't change on redeploy. If the agent surface is the
   problem and you can't redeploy, you can revoke individual connections
   from the profile page (each OAuth connection is a row in
   `api_tokens`).

5. **Database:** if a migration is the cause, write the forward fix
   (section 3) and ship it as a hotfix PR to `main` — the whole path
   (who may ship it, its gates, the bypass escape hatch, the automatic
   backport) is [hotfix.md](./hotfix.md). If data was destroyed, go to
   [backup-restore.md](./backup-restore.md).
6. **Make the revert durable.** A dashboard rollback isn't recorded in
   git. The next deploy that touches the Worker paths will re-ship
   whatever is on `main`. Land the revert PR (section 2) straight away.
7. **Verify** (section 6), then write the postmortem.

## 6. Verify a rollback

- `gh run list --workflow deploy-prod.yml --limit 3`: the deploy run is
  green and a new `release-rN` tag exists.
- Open the app, sign in, open a board, and move a card. This exercises
  SSR, the Supabase session, and a write.
- MCP: from a connected client, call `get_me` then `list_workspaces`
  (both are always-on, `BASELINE_OPS` in `src/lib/mcp-permissions.ts`).
- Workers Logs (Cloudflare dashboard, 3-day retention per
  [observability.md](observability.md)): no new exceptions.
- Installed PWAs pick up the rolled-back Worker through the service worker
  update flow (`src/lib/sw-update.ts`). Open tabs look for it every 5
  minutes and apply it on the next navigation or when hidden, so expect a
  short delay before every client is on the old version.
- If the bad release bumped the client cache's `VERSION`
  (`src/lib/cache.ts`), rolled-back clients fail to open the newer
  IndexedDB. `openDb` resolves `null` on error, so they run with no
  cache until it's cleared. That's slower, but nothing breaks.

## Checklist

- [ ] Bad release identified (`release-rN` / `preview-rN`) and the legs it deployed are known
- [ ] Worker / MCP rolled back (revert PR, or emergency provider rollback followed by a revert PR)
- [ ] No migration file deleted; any schema undo is a new forward migration
- [ ] `main` absorbed into `preview` with a merge commit if the revert went straight to `main`
- [ ] Verified on the environment (section 6)
- [ ] Incident closed with a postmortem if it met the threshold in [incident.md](./incident.md)
