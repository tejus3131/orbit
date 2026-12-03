-- 0092: boards.workspace_id and teams.workspace_id cannot change (card
-- #239). Mia is a seeded editor of Roadmap and admin of the Platform
-- team, owner of neither workspace. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

-- Rows a write touched: an RLS-filtered UPDATE fails silently.
create function pg_temp.affected(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.affected(text) to authenticated;

select set_config('request.jwt.claims',
  json_build_object('sub', '5eed0000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true);
set local role authenticated;

select throws_ok(
  $q$update public.boards set workspace_id = '5eed0000-0000-4000-8001-00000000000b'
      where id = '5eed0000-0000-4000-8003-000000000001'$q$,
  '42501', 'boards.workspace_id cannot change',
  'a board editor cannot move the board to another workspace');
select throws_ok(
  $q$update public.boards set workspace_id = null
      where id = '5eed0000-0000-4000-8003-000000000001'$q$,
  '42501', 'boards.workspace_id cannot change',
  'a board editor cannot detach the board from its workspace');
select is(pg_temp.affected(
  $q$update public.boards set description = 'pgtap guard probe'
      where id = '5eed0000-0000-4000-8003-000000000001'$q$),
  1, 'the same editor can still edit the board');

select throws_ok(
  $q$update public.teams set workspace_id = '5eed0000-0000-4000-8001-00000000000b'
      where id = '5eed0000-0000-4000-8002-000000000001'$q$,
  '42501', 'teams.workspace_id cannot change',
  'a team admin cannot move the team to another workspace');
select is(pg_temp.affected(
  $q$update public.teams set description = 'pgtap guard probe'
      where id = '5eed0000-0000-4000-8002-000000000001'$q$),
  1, 'the same admin can still edit the team');

-- The rule binds every writer, not only API roles.
reset role;
select throws_ok(
  $q$update public.boards set workspace_id = '5eed0000-0000-4000-8001-00000000000b'
      where id = '5eed0000-0000-4000-8003-000000000001'$q$,
  '42501', 'boards.workspace_id cannot change',
  'a privileged writer cannot move a board either');
select throws_ok(
  $q$update public.teams set workspace_id = '5eed0000-0000-4000-8001-00000000000b'
      where id = '5eed0000-0000-4000-8002-000000000001'$q$,
  '42501', 'teams.workspace_id cannot change',
  'a privileged writer cannot move a team either');
select is((select workspace_id from public.boards where id = '5eed0000-0000-4000-8003-000000000001'),
  '5eed0000-0000-4000-8001-00000000000a'::uuid, 'the board is still in its workspace');

select * from finish();
rollback;
