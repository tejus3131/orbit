-- 47: person teams, their seats and the `everyone` team (card #340,
-- ADR-0031).
--
-- The rules under test: every membership has one person team and a seat
-- in it and in `everyone`; no seat survives leaving; returning finds the
-- same person team with nothing else; only the database writes these
-- teams; people do not see them. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

create temp table base on commit drop as select current_user as role_name;

-- Run one statement the way the web app does (PostgREST: role
-- authenticated under the caller's JWT) and report rows or the error.
create function pg_temp.as_user(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_rows bigint;
  r text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
    get diagnostics v_rows = row_count;
    r := v_rows::text;
  exception when others then
    r := sqlerrm;
  end;
  perform set_config('role', v_role, true);
  perform set_config('request.jwt.claims', '', true);
  return r;
end;
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('47000000-0000-0000-0000-000000000001', 't47-owner@example.test', '{"name":"Ola"}'),
  ('47000000-0000-0000-0000-000000000002', 't47-member@example.test', '{"name":"Mia"}');
insert into public.workspaces (id, name, slug, owner_id) values
  ('47000000-0000-0000-0000-0000000000aa', 'T47', 't47',
   '47000000-0000-0000-0000-000000000001');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('47000000-0000-0000-0000-0000000000aa', '47000000-0000-0000-0000-000000000001', 'owner')
on conflict do nothing;
insert into public.workspace_members (workspace_id, user_id, role) values
  ('47000000-0000-0000-0000-0000000000aa', '47000000-0000-0000-0000-000000000002', 'member');

create temp table mia on commit drop as
select id from public.teams
where workspace_id = '47000000-0000-0000-0000-0000000000aa'
  and account_id = '47000000-0000-0000-0000-000000000002';
grant select on mia to authenticated;

select is(
  (select count(*)::int from public.teams
   where workspace_id = '47000000-0000-0000-0000-0000000000aa' and kind = 'person'),
  2, 'each member has one person team');
select is(
  (select count(*)::int from public.teams
   where workspace_id = '47000000-0000-0000-0000-0000000000aa' and kind = 'everyone'),
  1, 'the workspace has one everyone team');
select is(
  (select count(*)::int from public.team_members tm
   join public.teams t on t.id = tm.team_id
   where t.workspace_id = '47000000-0000-0000-0000-0000000000aa'
     and tm.user_id = '47000000-0000-0000-0000-000000000002'
     and tm.role = 'member'),
  2, 'a member sits in their person team and in everyone, never as admin');
select is((select name from public.teams where id = (select id from mia)), 'Mia',
  'the person team takes the account name');

select is(
  pg_temp.as_user('47000000-0000-0000-0000-000000000001',
    $q$select 1 from public.teams where workspace_id = '47000000-0000-0000-0000-0000000000aa'$q$),
  '3', 'members read the person and everyone teams of their workspace');
select is(
  pg_temp.as_user('47000000-0000-0000-0000-000000000002',
    $q$select 1 from public.team_members where user_id = '47000000-0000-0000-0000-000000000002'$q$),
  '0', 'nor the seats in them, their own included');
select is(
  pg_temp.as_user('47000000-0000-0000-0000-000000000001',
    $q$update public.teams set name = 'x' where id = (select id from pg_temp.mia)$q$),
  '0', 'an owner cannot rename a person team');
select matches(
  pg_temp.as_user('47000000-0000-0000-0000-000000000001',
    $q$select public.mcp_add_team_member('47000000-0000-0000-0000-000000000001',
         jsonb_build_object('team_id', (select id from pg_temp.mia),
                            'user_id', '47000000-0000-0000-0000-000000000001'))$q$),
  'ORB_FORBIDDEN|ORB_NOT_FOUND', 'nor add anyone to it through a definer op');
select throws_ok(
  $q$delete from public.team_members where team_id = (select id from pg_temp.mia)$q$,
  null, null, 'a direct write to a person seat is refused whoever runs it');
select throws_ok(
  $q$update public.teams set kind = 'person'
     where id = (select id from public.teams where kind = 'group' limit 1)$q$,
  null, null, 'a group team cannot become a person team');

update public.profiles set display_name = 'Mia R'
where id = '47000000-0000-0000-0000-000000000002';
select is((select name from public.teams where id = (select id from mia)), 'Mia R',
  'a rename follows while they are a member');

-- Leaving.
delete from public.workspace_members
where workspace_id = '47000000-0000-0000-0000-0000000000aa'
  and user_id = '47000000-0000-0000-0000-000000000002';
select is(
  (select count(*)::int from public.team_members
   where user_id = '47000000-0000-0000-0000-000000000002'
     and workspace_id = '47000000-0000-0000-0000-0000000000aa'),
  0, 'leaving removes every seat');
select is(
  (select count(*)::int from public.teams where id = (select id from mia)),
  1, 'the person team stays');
update public.profiles set display_name = 'Mia Later'
where id = '47000000-0000-0000-0000-000000000002';
select is((select name from public.teams where id = (select id from mia)), 'Mia R',
  'a former member''s name stays as it was');

-- Returning.
insert into public.workspace_members (workspace_id, user_id, role) values
  ('47000000-0000-0000-0000-0000000000aa', '47000000-0000-0000-0000-000000000002', 'member');
select is(
  (select id from public.teams
   where workspace_id = '47000000-0000-0000-0000-0000000000aa'
     and account_id = '47000000-0000-0000-0000-000000000002'),
  (select id from mia), 'returning finds the same person team');
select is(
  (select count(*)::int from public.team_members
   where user_id = '47000000-0000-0000-0000-000000000002'
     and workspace_id = '47000000-0000-0000-0000-0000000000aa'),
  2, 'with only the two seats a new member gets');

-- Deleting the account.
delete from auth.users where id = '47000000-0000-0000-0000-000000000002';
select is(
  (select name || '/' || coalesce(account_id::text, 'none') from public.teams
   where id = (select id from mia)),
  'Mia Later/none', 'account deletion keeps the name and drops the link');
select is(
  (select count(*)::int from public.team_members where team_id = (select id from mia)),
  0, 'and leaves no seat');

-- Deleting the workspace takes its teams with it.
select is(
  pg_temp.as_user('47000000-0000-0000-0000-000000000001',
    $q$delete from public.workspaces where id = '47000000-0000-0000-0000-0000000000aa'$q$),
  '1', 'an empty workspace can still be deleted');
select is(
  (select count(*)::int from public.teams
   where workspace_id = '47000000-0000-0000-0000-0000000000aa'),
  0, 'with its person and everyone teams');

select * from finish();
rollback;
