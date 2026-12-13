-- 0098: board creation follows the workspace's setting at the database
-- layer — boards_insert_member applies workspaces.board_creation to
-- every writer (web, MCP, direct SQL). Seed Alpha runs the default
-- 'team_admins': Mia (member) admins the Platform team, Vic (member)
-- belongs to no team, Olivia owns the workspace, Otto is not a member.
-- Each insert targets its own board so one hole cannot hide another.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

create function pg_temp.act_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
$$;

-- One authenticated session; act_as swaps the acting user.
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004');
set local role authenticated;

-- ── the seed default ('team_admins') ───────────────────────────────────
-- Vic: a plain member on no team — the setting does not admit him.
select throws_ok(
  $$insert into public.boards (workspace_id, name, created_by)
    values ('5eed0000-0000-4000-8001-00000000000a', 'Vic direct insert',
            '5eed0000-0000-4000-8000-000000000004')$$,
  '42501', null,
  'a plain member''s direct insert is refused under team_admins');

-- Mia: a member who admins the Platform team — the setting admits her.
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003');
select lives_ok(
  $$insert into public.boards (workspace_id, name, created_by)
    values ('5eed0000-0000-4000-8001-00000000000a', 'Mia team-admin insert',
            '5eed0000-0000-4000-8000-000000000003')$$,
  'a team admin''s direct insert is allowed under team_admins');
select throws_ok(
  $$insert into public.boards (workspace_id, name, created_by)
    values ('5eed0000-0000-4000-8001-00000000000a', 'Mia for Vic',
            '5eed0000-0000-4000-8000-000000000004')$$,
  '42501', null,
  'an insert must name its creator as the owner');

-- ── 'everyone' admits every member (and nobody else) ──────────────────
-- The owner flips the setting through the same RLS the app uses.
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001');
update public.workspaces set board_creation = 'everyone'
  where id = '5eed0000-0000-4000-8001-00000000000a';

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004');
select lives_ok(
  $$insert into public.boards (workspace_id, name, created_by)
    values ('5eed0000-0000-4000-8001-00000000000a', 'Vic under everyone',
            '5eed0000-0000-4000-8000-000000000004')$$,
  'everyone admits a plain member''s insert');

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005');
select throws_ok(
  $$insert into public.boards (workspace_id, name, created_by)
    values ('5eed0000-0000-4000-8001-00000000000a', 'Otto under everyone',
            '5eed0000-0000-4000-8000-000000000005')$$,
  '42501', null,
  'everyone admits members only — a non-member is still refused');

-- ── 'admins' is the narrowest setting ──────────────────────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001');
update public.workspaces set board_creation = 'admins'
  where id = '5eed0000-0000-4000-8001-00000000000a';

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003');
select throws_ok(
  $$insert into public.boards (workspace_id, name, created_by)
    values ('5eed0000-0000-4000-8001-00000000000a', 'Mia under admins',
            '5eed0000-0000-4000-8000-000000000003')$$,
  '42501', null,
  'admins leaves a team admin''s insert refused');

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001');
select lives_ok(
  $$insert into public.boards (workspace_id, name, created_by)
    values ('5eed0000-0000-4000-8001-00000000000a', 'Olivia under admins',
            '5eed0000-0000-4000-8000-000000000001')$$,
  'the workspace owner''s insert is allowed under every setting');

select * from finish();
rollback;
