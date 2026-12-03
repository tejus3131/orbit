-- 0094: purge_board refuses callers without the right role (including
-- none at all), and the definer write functions are not executable by
-- anon. Roadmap is owned by Olivia in workspace A; Adam admins it, Mia
-- is a plain member, user 6 owns workspace B and is not in A. Each
-- refusal targets its own board so one hole cannot hide another.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

create function pg_temp.act_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
$$;

-- ── who cannot execute at all ─────────────────────────────────────────
select ok(not has_function_privilege('anon', f, 'execute'), 'anon cannot execute ' || f)
from unnest(array[
  'public.accept_workspace_invite(text)',
  'public.delete_board_message(uuid)',
  'public.delete_comment(uuid)',
  'public.log_board_mentions(text, text, uuid, uuid, uuid)',
  'public.log_card_mentions(text, text, uuid, uuid, uuid)',
  'public.purge_board(uuid)',
  'public.purge_workspace_boards(uuid)',
  'public.resolve_card(uuid)',
  'public.unresolve_card(uuid)'
]) as f;
select ok(has_function_privilege('authenticated', 'public.purge_board(uuid)', 'execute'),
  'signed-in users can still execute purge_board');

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok(
  $q$select public.purge_board('5eed0000-0000-4000-8003-000000000001')$q$,
  '42501', null, 'a signed-out caller cannot purge a board');

-- ── signed in, wrong role ─────────────────────────────────────────────
reset role;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000006');
set local role authenticated;
select throws_ok(
  $q$select public.purge_board('5eed0000-0000-4000-8003-000000000003')$q$,
  'P0001', 'board not found or no access',
  'someone outside the workspace cannot purge its board');

reset role;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003');
set local role authenticated;
select throws_ok(
  $q$select public.purge_board('5eed0000-0000-4000-8003-000000000004')$q$,
  'P0001', 'board not found or no access',
  'a plain member who does not own the board cannot purge it');

reset role;
select is((select count(*)::int from public.boards where id in (
  '5eed0000-0000-4000-8003-000000000001',
  '5eed0000-0000-4000-8003-000000000003',
  '5eed0000-0000-4000-8003-000000000004')),
  3, 'every board survived its refused call');

-- ── right role ────────────────────────────────────────────────────────
-- Platform is owned by Adam; Olivia owns the workspace.
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.purge_board('5eed0000-0000-4000-8003-000000000002')->>'ok', 'true',
  'a workspace owner can purge a board they do not own');

reset role;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000002');
set local role authenticated;
select is(public.purge_board('5eed0000-0000-4000-8003-000000000004')->>'ok', 'true',
  'a workspace admin can purge one too');

select * from finish();
rollback;
