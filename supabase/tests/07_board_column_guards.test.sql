-- 0093: boards.owner_id never changes, and boards.access_delegation
-- only a workspace owner/admin may set (card #240). Mia is a seeded
-- editor of Roadmap (explicit grant) and admin of the Platform team,
-- but a plain member of workspace A — an editor, not a workspace
-- owner/admin. Olivia owns workspace A, Adam admins it. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(21);

-- Rows a write touched: an RLS-filtered UPDATE fails silently.
create function pg_temp.affected(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.affected(text) to authenticated;

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('owner',  '5eed0000-0000-4000-8000-000000000001'),
  ('admin',  '5eed0000-0000-4000-8000-000000000002'),
  ('member', '5eed0000-0000-4000-8000-000000000003'),
  ('roadmap', '5eed0000-0000-4000-8003-000000000001');
grant select on ids to service_role, authenticated;

create function pg_temp.act_as(p_key text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', (select v from ids where k = p_key), 'role', 'authenticated')::text, true);
$$;

-- mcp_exec as a legacy (unscoped) connection of p_who. It flips the
-- role to authenticated, so restore the session role after every call.
create function pg_temp.mcp(p_who text, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec((select v from ids where k = p_who), p_op, p_arg, null, null, null) into r;
  reset role;
  return r;
end $$;
grant execute on function pg_temp.mcp(text, text, jsonb) to service_role, authenticated;

-- ── a board editor (the REST context PostgREST gives) ─────────────────
select pg_temp.act_as('member');
set local role authenticated;

select throws_ok(
  $q$update public.boards set owner_id = '5eed0000-0000-4000-8000-000000000004'
      where id = '5eed0000-0000-4000-8003-000000000001'$q$,
  '42501', 'boards.owner_id cannot change',
  'a board editor cannot change the board''s owner');
select throws_ok(
  $q$update public.boards set owner_id = null
      where id = '5eed0000-0000-4000-8003-000000000001'$q$,
  '42501', 'boards.owner_id cannot change',
  'a board editor cannot blank the owner either');
select throws_ok(
  $q$update public.boards set access_delegation = true
      where id = '5eed0000-0000-4000-8003-000000000001'$q$,
  '42501', 'boards.access_delegation can only be changed by a workspace owner or admin',
  'an editor who is not a workspace owner/admin (team admin does not count) cannot change who may grant board access');
select is(pg_temp.affected(
  $q$update public.boards set description = 'pgtap guard probe'
      where id = '5eed0000-0000-4000-8003-000000000001'$q$),
  1, 'the same editor can still edit the board');

-- ── the web path: owners and admins keep the setting ──────────────────
reset role;
select pg_temp.act_as('owner');
set local role authenticated;

select is(pg_temp.affected(
  $q$update public.boards set access_delegation = true
      where id = '5eed0000-0000-4000-8003-000000000001'$q$),
  1, 'a workspace owner can change who may grant board access');
select is((select access_delegation from public.boards where id = '5eed0000-0000-4000-8003-000000000001'),
  true, 'the delegation flag actually changed');

reset role;
select pg_temp.act_as('admin');
set local role authenticated;

select is(pg_temp.affected(
  $q$update public.boards set access_delegation = false
      where id = '5eed0000-0000-4000-8003-000000000001'$q$),
  1, 'a workspace admin can change it too');
select is((select access_delegation from public.boards where id = '5eed0000-0000-4000-8003-000000000001'),
  false, 'the delegation flag changed back');
select throws_ok(
  $q$update public.boards set owner_id = '5eed0000-0000-4000-8000-000000000002'
      where id = '5eed0000-0000-4000-8003-000000000001'$q$,
  '42501', 'boards.owner_id cannot change',
  'the owner rule binds the workspace owner too');

-- ── an editor who is not in the workspace at all: under 0112 there is
-- no such editor anymore — a non-member's override is inert, so the
-- row is not theirs to write at all (the guard never sees them).
reset role;
insert into public.board_access (board_id, user_id, access)
values ('5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8000-000000000006', 'edit')
on conflict (board_id, user_id) do update set access = 'edit';
select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000006","role":"authenticated"}', true);
set local role authenticated;

select is(public.user_workspace_role('5eed0000-0000-4000-8001-000000000001'), null,
  'the outside editor really has no workspace role');
select is(public.user_board_access('5eed0000-0000-4000-8003-000000000001'), null,
  'a non-member with an override has no access at all (ADR-0024: membership is the precondition)');
select is(pg_temp.affected(
  $q$update public.boards set access_delegation = true
      where id = '5eed0000-0000-4000-8003-000000000001'$q$),
  0, 'a non-member''s override is inert — the board is not theirs to edit, so the delegation guard never sees them');

-- ── the MCP path, called the way the edge function calls it ────────────
reset role;
-- Bea's counter-fixture override (0112 made it inert) stays behind in
-- the fixture set; the seed's own rows are untouched.

select throws_like($$select pg_temp.mcp('member', 'update_board', '{"board_id":"5eed0000-0000-4000-8003-000000000001","access_delegation":true}')$$,
  'ORB_FORBIDDEN%',
  'MCP: a plain member is refused by the op''s own gate');
select is(pg_temp.mcp('owner', 'update_board', '{"board_id":"5eed0000-0000-4000-8003-000000000001","access_delegation":true}')->>'ok',
  'true', 'MCP: a workspace owner can still change it');
select is((select access_delegation from public.boards where id = '5eed0000-0000-4000-8003-000000000001'),
  true, 'the MCP write landed');
select is(pg_temp.mcp('admin', 'update_board', '{"board_id":"5eed0000-0000-4000-8003-000000000001","access_delegation":false}')->>'ok',
  'true', 'MCP: a workspace admin can still change it');
select is((select access_delegation from public.boards where id = '5eed0000-0000-4000-8003-000000000001'),
  false, 'the MCP write landed again');
select is(pg_temp.mcp('member', 'update_board', '{"board_id":"5eed0000-0000-4000-8003-000000000001","name":"Roadmap"}')->'data'->>'name',
  'Roadmap', 'MCP: ordinary board edits by editors still work');

-- ── the owner rule binds every writer, not only API roles ──────────────
-- Drop the transaction-local claims first: the delegation guard below
-- must see no acting user.
reset role;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok(
  $q$update public.boards set owner_id = '5eed0000-0000-4000-8000-000000000002'
      where id = '5eed0000-0000-4000-8003-000000000001'$q$,
  '42501', 'boards.owner_id cannot change',
  'a privileged writer cannot change the owner either');
select is(pg_temp.affected(
  $q$update public.boards set access_delegation = true
      where id = '5eed0000-0000-4000-8003-000000000001'$q$),
  1, 'a maintenance role with no acting user keeps the delegation write (the fixtures rely on it)');
select is((select owner_id from public.boards where id = '5eed0000-0000-4000-8003-000000000001'),
  '5eed0000-0000-4000-8000-000000000001'::uuid, 'the board still has its owner');

select * from finish();
rollback;
