# Backup and restore

**Type:** Runbook
**Status:** Proposed (sections 2–3 are not implemented)
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-01
**Describes:** current (section 1) · target (sections 2–3)
**Purpose:** What protects Orbit's data today, a proposed scheduled logical backup, and the restore drill.

Orbit's data lives in two free-tier Supabase projects (prod and preview,
ADR-12, [ci-cd.md](ci-cd.md) → Environments). Prod holds real user
data. Preview holds CI-owned test data and needs no backup.

> **All steps in this runbook are maintainer-run.** They need the
> database password or a Supabase access token. Agents don't hold those
> and must not ask for them (AGENTS.md → Hard rules).

---

## 1. What exists today

| Protection                | Status in this repo                                                                                                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Supabase platform backups | Free plan: as far as I know, **no downloadable daily backups and no point-in-time recovery**. Both are paid-plan features. **Verify in dashboard** (Database → Backups).                                                                                                             |
| Project pausing           | Free projects pause after a week of inactivity. `.github/workflows/keep-alive.yml` pings both projects weekly (Mondays 04:17 UTC) to prevent it. A paused project keeps its data, but restoring it is manual and time-limited. **Verify the current window in dashboard.**           |
| Logical backup (pg_dump)  | **None.** No workflow, script, or artifact.                                                                                                                                                                                                                                          |
| Schema                    | Fully rebuildable from `supabase/migrations/**` (the only schema path, ADR-12). `supabase db reset` replays it locally.                                                                                                                                                              |
| Storage (avatars)         | Since `0086_avatar_from_auth_metadata.sql` the avatar URL comes from Supabase Auth metadata (`custom_avatar_url` for uploads, else the provider image). The uploaded image files sit in Supabase Storage, and a DB dump doesn't cover them. **Verify bucket contents in dashboard.** |
| Auth users (`auth.users`) | Lives in the same Postgres, so a full-database dump includes the `auth` schema. A `public`-only dump does not.                                                                                                                                                                       |

Consequences today:

- **Schema loss is recoverable.** Migrations rebuild it.
- **Data loss isn't recoverable.** A bad migration, a mistaken purge
  (`purge_board`, `purge_workspace_boards`), or an account-level problem
  can't be undone from anything this repo controls.
- Some guards cut the risk without being backups. Cards, tags, and teams
  with members can't be deleted except through an explicit purge path
  (`guard_card_delete`, `guard_tag_delete`, `guard_team_delete`,
  `guard_workspace_delete`, latest definitions in
  `supabase/migrations/0085_rebrand_orbit.sql`), and migrations are
  forward-only ([rollback.md](./rollback.md)).

## 2. Proposal: scheduled logical backup (not implemented)

A weekly `pg_dump` of prod, run by GitHub Actions in a protected
environment, stored as a workflow artifact.

### Shape

- **Workflow:** `.github/workflows/backup-prod.yml` (new). Triggered by
  `schedule` (weekly, off the hour, offset from keep-alive) plus
  `workflow_dispatch`.
- **Environment:** a new `backup` environment with **required
  reviewers off** (so it can run unattended) and **deployment branches
  limited to `main`**. Its only secret is a read-only DB credential (next
  bullet). It must not reuse the `production` environment, because that
  one requires approval and holds deploy credentials. ADR-15 still
  applies: no PR-triggered job can reach it.
- **Credential:** a dedicated Postgres role with read-only access
  (`pg_read_all_data` or explicit `SELECT` grants) on `public` and
  `auth`, connecting through the session pooler. GitHub runners are
  IPv4-only; see the IPv4 note in `deploy-prod.yml`. Secret name
  `BACKUP_DB_URL`. Never reuse `SUPABASE_DB_PASSWORD`, because that's
  the owner password `db push` uses.
- **Command:** `supabase db dump` (CLI pinned to the same `3.4.0` as the
  deploy workflows) with `--db-url "$BACKUP_DB_URL"`, run three times:
  roles, schema, and `--data-only`. Or use plain `pg_dump --format=custom`
  for a single restorable archive. Decide when implementing. The custom
  format restores selectively, which the drill below assumes.
- **Encryption:** encrypt the dump before upload (`age` with a public
  recipient key committed to the repo; the private key stays offline
  with the maintainer). The repo is public and workflow artifacts can be
  downloaded by anyone with read access to the run, so **an unencrypted
  dump would leak every user's data**.
- **Retention:** `actions/upload-artifact` with `retention-days: 90`.
  Check the repository's max artifact retention setting and storage quota
  before relying on it. If the dump grows, move to an R2 bucket with a
  lifecycle rule. R2's free tier covers this scale; verify current
  allowances first.
- **Docs:** adding the workflow means adding it to `docs/runbooks/ci-cd.md` in the
  same commit (the same-commit rule), plus its CLIs to the CLI inventory.

### Why not just upgrade the plan

That's a cost decision ($0 rule, ADR-8 spirit). It's the better answer
once there are paying users or the data matters more than the budget.
Record it as an ADR when it happens.

## 3. Restore drill (maintainer-run)

Run the drill **quarterly** and after any change to the backup workflow. A
backup that's never been restored isn't a backup.

### 3a. Drill: restore into a local stack

1. Download the latest backup artifact from the `backup-prod` run
   (`gh run download <run-id>`) and decrypt it locally with the offline
   key. Keep the plaintext out of the repo directory.
2. Start a clean local stack: `supabase start && supabase db reset`. This
   gives the schema from migrations.
3. Restore data only (the schema already exists):
   `pg_restore --data-only --disable-triggers -d postgresql://postgres:postgres@127.0.0.1:54322/postgres <dump>`.
   `--disable-triggers` matters. Without it, the delete guards and the
   events/provenance triggers (`events_agent` and friends) would fire
   during restore.
4. Check:
   - row counts for `workspaces`, `boards`, `cards`, `events`,
     `notifications`, `api_tokens` match the dump's counts
   - `card_counters.comment_count` matches `count(*)` of `card_comments`
     per card (the trigger-maintained counters from
     `0074_card_counters.sql`; with triggers disabled during restore they
     only stay right if the dump was consistent)
   - sign in locally as a restored user and open a board (`pnpm dev:node`)
5. Record the drill (date, dump size, restore time, problems) as a
   comment on the backup card on the Orbit board.
6. Destroy the plaintext dump and `supabase stop --no-backup`.

### 3b. Real restore into prod (data loss incident)

Only as part of an incident ([incident.md](./incident.md)).

1. Freeze writes. The quickest way is to roll the Worker back to a build
   that shows a maintenance page, or revoke MCP tokens. Note that there's
   no maintenance mode in the app today (audit A-46).
2. Restore the dump into a **scratch** project or local stack first
   (3a), then pull out only the affected rows (for example, one
   workspace's boards).
3. Write the rows back with a one-off SQL script run by the maintainer
   against the prod pooler. Don't use a migration: migrations are schema
   history and replay on every `db reset`.
4. Make the restored rows pass RLS and the guards. Re-run the read paths
   as an affected user.
5. Postmortem, using `docs/process/templates/postmortem.md`.

## Checklist

- [ ] Dashboard checked: current free-plan backup/PITR/pause-restore terms written into section 1 (replace each "verify in dashboard")
- [ ] Decision recorded: implement section 2, or upgrade the plan (ADR)
- [ ] If implemented: `backup` environment + read-only role + `BACKUP_DB_URL` secret + encryption key pair
- [ ] `docs/runbooks/ci-cd.md` updated in the same commit as the workflow
- [ ] First restore drill (3a) completed and recorded
- [ ] Quarterly drill reminder set
