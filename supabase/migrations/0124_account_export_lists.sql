-- 0124_account_export_lists.sql — generated from supabase/schemas/functions/account_export_lists.sql (card #158 item 3).
--
-- The declarative file is the source of truth; this migration is its
-- generated copy, not a hand edit. Change the file, then regenerate:
--   node scripts/gen-migration.mjs supabase/schemas/functions/account_export_lists.sql account_export_lists
-- A later change to the same function is a NEW migration (merged
-- history is never edited — L0 rule 1).
-- account_export_lists — the account export's lists section (card #225).
--
-- The export (src/routes/api/account/export.ts) reads everything through
-- the request-scoped client, so the lists SELECT policy (0115) hides the
-- caller's SOFT-DELETED lists from it — while the export's cards keep
-- their list_id references, which dangle without the rows. This helper
-- answers with the caller's lists across their workspaces, deleted ones
-- included (deleted_at in the row), so the export stays a complete copy
-- (GDPR Art. 15/20).
--
-- SECURITY DEFINER contract:
--   * Visibility: reads public.lists (and the access ladder inside
--     user_board_access) as the definer — past the lists SELECT
--     policy's `deleted_at is null` clause, which is the point: the
--     export must see the rows the live policy hides.
--   * Scope: answers for the JWT subject (auth.uid()) only — one row
--     per list whose board the caller can see (user_board_access is
--     not null, the same predicate every reader of lists is gated by).
--     No JWT, no rows: a service_role caller with no claims gets an
--     empty set.
--   * Writes: none. The function is a read.

create or replace function public.account_export_lists()
returns setof public.lists
language sql
stable
security definer
set search_path = public
as $$
  select l.*
  from public.lists l
  where public.user_board_access(l.board_id) is not null
$$;

comment on function public.account_export_lists() is
  'The account export''s lists section (card #225) — security definer because the lists SELECT policy (0115) hides soft-deleted rows and the export must include them (its cards keep list_id references); scoped to the JWT subject via user_board_access, so it never exceeds the caller''s own reach';

revoke execute on function public.account_export_lists() from public, anon;
grant  execute on function public.account_export_lists() to authenticated, service_role;
