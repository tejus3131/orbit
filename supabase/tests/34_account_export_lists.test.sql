-- 34: the account export's lists section (card #225, migration 0124).
--
-- The export reads lists through the request-scoped client, and the
-- lists SELECT policy (0115) hides soft-deleted rows — so the export's
-- cards kept dangling list_id references. account_export_lists() is a
-- security-definer read that answers for the JWT subject only: every
-- list whose board the caller can see, deleted ones included (with
-- deleted_at), and nothing more. Plain selects keep hiding the deleted
-- row — the export's hole is the RPC's purpose, not a policy change.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- One scalar query AS a user (their JWT, role authenticated): the
-- count their RLS lets them see. Same shape as 28's count_as.
create function pg_temp.count_as(p_user uuid, p_sql text) returns bigint
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  n bigint;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql into n;
  perform set_config('role', v_role, true);
  return n;
end $$;

-- One count AS role authenticated with NO JWT claims — the shape of a
-- service_role-shaped or claim-less caller reaching the RPC.
create function pg_temp.count_nojwt(p_sql text) returns bigint
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  n bigint;
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'authenticated', true);
  execute p_sql into n;
  perform set_config('role', v_role, true);
  return n;
end $$;

-- One scalar AS a user (their JWT, role authenticated): text out, for
-- RPC answers (the ->> 'deleted' of a delete through the web path).
create function pg_temp.scalar_as(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql into r;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- ── fixtures (supabase/seed.sql) ────────────────────────────────────────
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner, board 1 owner)
-- vic:      5eed0000-0000-4000-8000-000000000004 (view on board 1)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (no workspace, no board 1)
-- board 1:  5eed0000-0000-4000-8003-000000000001 (Roadmap, 200 cards)
-- list 11:  5eed0000-0000-4000-8004-000000000011 (Backlog — open cards)
-- list 14:  5eed0000-0000-4000-8004-000000000014 (Done — all resolved)
-- card 109: 5eed0000-0000-4000-8005-000000000109 (board 1, Done, resolved)

-- ── A. the setup: list 14 is soft-deleted through the web path ─────────

select is(
  (select pg_temp.scalar_as(
     '5eed0000-0000-4000-8000-000000000001'::uuid,
     $q$select public.mcp_delete_list(
        '5eed0000-0000-4000-8000-000000000001'::uuid,
        jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000014'::uuid))
        -> 'data' ->> 'deleted'$q$)),
  'true',
  'the Done list soft-deletes through the export''s own access path');

-- ── B. plain selects still hide it (the policy is unchanged) ────────────

select is(
  (select pg_temp.count_as(
     '5eed0000-0000-4000-8000-000000000001'::uuid,
     $q$select count(*) from public.lists
      where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$)),
  3::bigint,
  'a plain select shows the owner only the live lists (0115 unchanged)');

select is(
  (select pg_temp.count_as(
     '5eed0000-0000-4000-8000-000000000005'::uuid,
     $q$select count(*) from public.lists
      where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$)),
  0::bigint,
  'the outsider''s plain select shows none of board 1 (the RLS baseline)');

-- ── C. the RPC answers with live AND deleted, for the caller ────────────

select is(
  (select pg_temp.count_as(
     '5eed0000-0000-4000-8000-000000000001'::uuid,
     $q$select count(*) from public.account_export_lists()
      where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$)),
  4::bigint,
  'the owner''s export read includes all four of board 1''s lists');

select is(
  (select pg_temp.count_as(
     '5eed0000-0000-4000-8000-000000000001'::uuid,
     $q$select count(*) from public.account_export_lists()
      where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
        and deleted_at is not null$q$)),
  1::bigint,
  'exactly one of them is the soft-deleted row, riding with its deleted_at');

select is(
  (select pg_temp.count_as(
     '5eed0000-0000-4000-8000-000000000004'::uuid,
     $q$select count(*) from public.account_export_lists()
      where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$)),
  4::bigint,
  'a view-only member''s export read sees the same lists (the export is complete at every tier)');

-- ── D. scope: nobody else's lists ────────────────────────────────────────

select is(
  (select pg_temp.count_as(
     '5eed0000-0000-4000-8000-000000000005'::uuid,
     $q$select count(*) from public.account_export_lists()
      where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$)),
  0::bigint,
  'the outsider''s export read shows none of board 1 (the definer never widens the reach)');

select is(
  (select pg_temp.count_nojwt(
     $q$select count(*) from public.account_export_lists()
      where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$)),
  0::bigint,
  'no JWT, no rows (the scope is auth.uid(), so a claim-less caller gets an empty set)');

-- ── E. the cards' list_id references resolve ────────────────────────────

select is(
  (select pg_temp.count_as(
     '5eed0000-0000-4000-8000-000000000001'::uuid,
     $q$select count(*) from public.cards c
      where c.board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
        and not exists (
          select 1 from public.account_export_lists() l where l.id = c.list_id)$q$)),
  0::bigint,
  'no card on board 1 dangles: every list_id resolves inside the export read');

select is(
  (select pg_temp.count_as(
     '5eed0000-0000-4000-8000-000000000001'::uuid,
     $q$select count(*) from public.account_export_lists()
      where id = '5eed0000-0000-4000-8004-000000000014'::uuid
        and name = 'Done'$q$)),
  1::bigint,
  'the deleted row keeps its columns (the export payload shape is unchanged)');

-- ── F. grants: the explicit surface (0103's pattern) ────────────────────

select is(
  has_function_privilege('anon', 'public.account_export_lists()', 'execute'),
  false,
  'anon has no execute (PUBLIC and anon are revoked)');

select is(
  has_function_privilege('authenticated', 'public.account_export_lists()', 'execute'),
  true,
  'authenticated has execute (the export path''s role)');

select is(
  has_function_privilege('service_role', 'public.account_export_lists()', 'execute'),
  true,
  'service_role has execute (admin tooling), scoped to its (empty) claims');

select is(
  (select count(*)::int from pg_proc
    where proname = 'account_export_lists' and proconfig is not null
      and 'search_path=public' = any (proconfig) and prosecdef),
  1,
  'the function is security definer with a pinned search_path (L0 rule 6)');

select * from finish();
rollback;
