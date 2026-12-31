-- 51: the 0145 surfaces the older suites only touch in passing — the
-- account-deletion grace (request → preconditions → agent refusal →
-- sign-in cancel → purge handover), the status RPCs (set/get, the
-- join-time copy), and what leaving clears beyond the seat (open card
-- assignments, channel-kind channel access). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(25);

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

-- The same, but returning the statement's first value (for reads).
create function pg_temp.as_val(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql into r;
  exception when others then
    r := sqlerrm;
  end;
  perform set_config('role', v_role, true);
  perform set_config('request.jwt.claims', '', true);
  return r;
end;
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('51000000-0000-0000-0000-000000000001', 't51-owner@example.test', '{"name":"Ola"}'),
  ('51000000-0000-0000-0000-000000000002', 't51-member@example.test', '{"name":"Mia"}'),
  ('51000000-0000-0000-0000-000000000003', 't51-joiner@example.test', '{"name":"Noa"}');
insert into public.workspaces (id, name, slug) values
  ('51000000-0000-0000-0000-0000000000aa', 'T51 A', 't51a'),
  ('51000000-0000-0000-0000-0000000000bb', 'T51 B', 't51b');
select public.join_workspace('51000000-0000-0000-0000-0000000000aa', '51000000-0000-0000-0000-000000000001', 'owner');
select public.join_workspace('51000000-0000-0000-0000-0000000000aa', '51000000-0000-0000-0000-000000000002', 'member');
select public.join_workspace('51000000-0000-0000-0000-0000000000bb', '51000000-0000-0000-0000-000000000002', 'member');

-- ── the status RPCs ─────────────────────────────────────────────────────

-- One status, worn by every person team of the account (the row-count
-- of the function is not observable; the teams below are).
select pg_temp.as_user('51000000-0000-0000-0000-000000000002', $$select public.set_my_status(jsonb_build_object('emoji','🚀','label','shipping','dnd',true,'minutes',30))$$);
select is(
  (select bool_and(status_emoji = '🚀' and status_dnd and status_clear_at > now())
   from public.teams where kind = 'person'
     and account_id = '51000000-0000-0000-0000-000000000002'),
  true, 'every team wears the same armed status');

-- get_my_status keeps the old user_status shape, presets included.
insert into public.status_settings (account_id, presets, work_start, work_end)
values ('51000000-0000-0000-0000-000000000002',
        '[{"emoji":"☕","label":"focus","dnd":false}]'::jsonb, '09:00', '17:00')
on conflict (account_id) do update set presets = excluded.presets,
  work_start = excluded.work_start, work_end = excluded.work_end;
select is(
  pg_temp.as_val('51000000-0000-0000-0000-000000000002',
    $$select (public.get_my_status()) ->> 'emoji'$$),
  '🚀', 'get_my_status returns the current emoji');
select is(
  pg_temp.as_val('51000000-0000-0000-0000-000000000002',
    $$select (public.get_my_status()) -> 'presets' -> 0 ->> 'label'$$),
  'focus', 'get_my_status returns the saved presets');
select is(
  pg_temp.as_val('51000000-0000-0000-0000-000000000002',
    $$select (public.get_my_status()) ->> 'work_start'$$),
  '09:00', 'get_my_status returns the work hours');

-- A user with no status reads the EMPTY shape (defaults, not nulls).
select is(
  pg_temp.as_val('51000000-0000-0000-0000-000000000001',
    $$select (public.get_my_status()) ->> 'workdays'$$),
  '[1, 2, 3, 4, 5]', 'workdays default to Mon–Fri for a fresh account');

-- The join-time copy: Noa wears a status in A, joining B starts
-- wearing it there too.
select public.join_workspace('51000000-0000-0000-0000-0000000000aa', '51000000-0000-0000-0000-000000000003', 'member');
select pg_temp.as_val('51000000-0000-0000-0000-000000000003', $$select public.set_my_status(jsonb_build_object('emoji','🚀','label','shipping'))$$);
select public.join_workspace('51000000-0000-0000-0000-0000000000bb', '51000000-0000-0000-0000-000000000003', 'member');
select is(
  (select status_emoji from public.teams
   where kind = 'person' and workspace_id = '51000000-0000-0000-0000-0000000000bb'
     and account_id = '51000000-0000-0000-0000-000000000003'),
  '🚀', 'join_workspace copies the status the account already wears');

-- The first preset ever saved is kept (no settings row yet).
select is(
  pg_temp.as_val('51000000-0000-0000-0000-000000000003',
    $$select public.mcp_save_status_preset('51000000-0000-0000-0000-000000000003',
        '{"emoji":"x","label":"first"}') -> 'data' -> 'presets' -> 0 ->> 'label'$$),
  'first', 'the first saved preset is kept');

-- Leaving takes the status off that seat: do not disturb must not go on
-- silencing from a workspace left behind. A return wears today's status.
select pg_temp.as_user('51000000-0000-0000-0000-000000000003',
  $$select public.set_my_status('{"emoji":"x","label":"x","dnd":true}')$$);
select public.end_membership('51000000-0000-0000-0000-0000000000bb',
                             '51000000-0000-0000-0000-000000000003');
select pg_temp.as_user('51000000-0000-0000-0000-000000000003',
  $$select public.set_my_status('{"emoji":"y","label":"y","dnd":false}')$$);
select is(
  (select count(*)::int from public.teams
    where kind = 'person' and account_id = '51000000-0000-0000-0000-000000000003'
      and status_dnd),
  0, 'no workspace left behind keeps do not disturb on');
select is(
  pg_temp.as_val('51000000-0000-0000-0000-000000000003',
    $$select (public.get_my_status()) ->> 'emoji'$$),
  'y', 'and it never counts as the current status');
select public.join_workspace('51000000-0000-0000-0000-0000000000bb', '51000000-0000-0000-0000-000000000003', 'member');
select is(
  (select status_emoji from public.teams
    where kind = 'person' and workspace_id = '51000000-0000-0000-0000-0000000000bb'
      and account_id = '51000000-0000-0000-0000-000000000003'),
  'y', 'a return wears the current status');

-- ── the deletion grace ──────────────────────────────────────────────────

-- The happy path: a member with nothing owned asks, and lands in the
-- pending table (push subscriptions go at once).
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values ('51000000-0000-0000-0000-000000000002', 'https://push.example.test/1', 'k', 'a');
select is(pg_temp.as_user('51000000-0000-0000-0000-000000000002',
  'select public.request_account_deletion()'),
  '1', 'member: the request lands');
select is(
  (select count(*)::int from public.account_deletions
   where account_id = '51000000-0000-0000-0000-000000000002'
     and requested_at between now() - interval '1 minute' and now()),
  1, 'the pending row carries the request time');
select is(
  (select count(*)::int from public.push_subscriptions
   where user_id = '51000000-0000-0000-0000-000000000002'),
  0, 'push subscriptions are dropped at request time');

-- The precondition the old client owned: shared ownership first (Ola
-- owns T51 A and Mia is in it). Definer reads auth.uid(), so it runs as
-- the owner's JWT.
select is(pg_temp.as_val('51000000-0000-0000-0000-000000000001',
  $$select public.request_account_deletion()$$),
  'ORB_PRECONDITION', 'owner of a shared workspace: transfer first');

-- A pending account cannot drive an agent.
select throws_ok(
  $$select public.mcp_exec('51000000-0000-0000-0000-000000000002', 'list_boards', '{}', '{}', null, null)$$,
  'P0001', 'ORB_FORBIDDEN', 'mcp_exec refuses a pending-deletion account');

-- Signing in during the grace cancels.
update auth.users set last_sign_in_at = now()
 where id = '51000000-0000-0000-0000-000000000002';
select is(
  (select count(*)::int from public.account_deletions
   where account_id = '51000000-0000-0000-0000-000000000002'),
  0, 'a sign-in during the grace cancels the request');

-- The purge: a backdated request (planted directly — the preconditions
-- block shared owners through the front door) deletes the account and
-- hands the workspace to the remaining member.
insert into public.account_deletions (account_id, requested_at)
values ('51000000-0000-0000-0000-000000000001', now() - interval '31 days');
select public.purge_deleted_accounts();
select is(
  (select count(*)::int from auth.users
   where id = '51000000-0000-0000-0000-000000000001'),
  0, 'the purge deletes the account after the grace');
select is(
  (select count(*)::int from public.account_deletions
   where account_id = '51000000-0000-0000-0000-000000000001'),
  0, 'the cascade removes the pending row');
select is(
  (select t.workspace_role from public.teams t
   where t.kind = 'person' and t.workspace_id = '51000000-0000-0000-0000-0000000000aa'
     and t.account_id = '51000000-0000-0000-0000-000000000002'),
  'owner', 'the remaining member inherits the workspace');

-- One account that cannot be removed does not hold back the others.
create function pg_temp.refuse_delete() returns trigger language plpgsql as $$
begin raise exception 'kept'; end $$;
create trigger t51_refuse before delete on auth.users for each row
  when (old.id = '51000000-0000-0000-0000-000000000003')
  execute function pg_temp.refuse_delete();
insert into auth.users (id, email) values
  ('51000000-0000-0000-0000-000000000004', 't51-other@example.test');
insert into public.account_deletions (account_id, requested_at) values
  ('51000000-0000-0000-0000-000000000003', now() - interval '32 days'),
  ('51000000-0000-0000-0000-000000000004', now() - interval '31 days');
select public.purge_deleted_accounts();
select is(
  (select string_agg(right(id::text, 1), ',' order by id) from auth.users
    where id in ('51000000-0000-0000-0000-000000000003',
                 '51000000-0000-0000-0000-000000000004')),
  '3', 'the purge goes on past an account it cannot remove');
drop trigger t51_refuse on auth.users;

-- ── leaving clears more than the seat ───────────────────────────────────

-- Mia (still a member of A and B) holds an open card assignment, a
-- resolved one, and channel access on a channel-kind channel and a dm.
insert into public.boards (id, workspace_id, name, created_by)
values ('51000000-0000-0000-0000-0000000000c1',
        '51000000-0000-0000-0000-0000000000aa', 'T51 board',
        '51000000-0000-0000-0000-000000000002');
insert into public.lists (id, board_id, name, position)
values ('51000000-0000-0000-0000-0000000000d1',
        '51000000-0000-0000-0000-0000000000c1', 'list', 100);
insert into public.cards (id, board_id, list_id, title, created_by)
values ('51000000-0000-0000-0000-0000000000e1',
        '51000000-0000-0000-0000-0000000000c1',
        '51000000-0000-0000-0000-0000000000d1', 'open card',
        '51000000-0000-0000-0000-000000000002'),
       ('51000000-0000-0000-0000-0000000000e2',
        '51000000-0000-0000-0000-0000000000c1',
        '51000000-0000-0000-0000-0000000000d1', 'resolved card',
        '51000000-0000-0000-0000-000000000002');
update public.cards set resolved_at = now()
 where id = '51000000-0000-0000-0000-0000000000e2';
insert into public.card_assignees (card_id, team_id)
values ('51000000-0000-0000-0000-0000000000e1',
        public.person_of('51000000-0000-0000-0000-0000000000aa', '51000000-0000-0000-0000-000000000002')),
       ('51000000-0000-0000-0000-0000000000e2',
        public.person_of('51000000-0000-0000-0000-0000000000aa', '51000000-0000-0000-0000-000000000002'));
insert into public.channels (id, workspace_id, kind, name, private, dm_key)
values ('51000000-0000-0000-0000-0000000000f1', '51000000-0000-0000-0000-0000000000aa', 'channel', 'general', false, null),
       ('51000000-0000-0000-0000-0000000000f2', '51000000-0000-0000-0000-0000000000aa', 'dm', null, true, 'two people');
insert into public.channel_access (channel_id, team_id, access)
values ('51000000-0000-0000-0000-0000000000f1',
        public.person_of('51000000-0000-0000-0000-0000000000aa', '51000000-0000-0000-0000-000000000002'), 'post'),
       ('51000000-0000-0000-0000-0000000000f2',
        public.person_of('51000000-0000-0000-0000-0000000000aa', '51000000-0000-0000-0000-000000000002'), 'post');

select public.end_membership('51000000-0000-0000-0000-0000000000aa',
                             '51000000-0000-0000-0000-000000000002');
select is(
  (select count(*)::int from public.card_assignees a
   join public.cards c on c.id = a.card_id
   where a.team_id = public.person_of('51000000-0000-0000-0000-0000000000aa', '51000000-0000-0000-0000-000000000002')
     and c.resolved_at is null),
  0, 'leaving clears open card assignments');
select is(
  (select count(*)::int from public.card_assignees
   where card_id = '51000000-0000-0000-0000-0000000000e2'),
  1, 'resolved assignments are history — they stay');
select is(
  (select count(*)::int from public.channel_access
   where channel_id = '51000000-0000-0000-0000-0000000000f1'),
  0, 'leaving clears channel-kind channel access');
select is(
  (select count(*)::int from public.channel_access
   where channel_id = '51000000-0000-0000-0000-0000000000f2'),
  1, 'dm access is not the departing member''s to clear');
select is(
  (select t.workspace_role from public.teams t
   where t.kind = 'person' and t.workspace_id = '51000000-0000-0000-0000-0000000000aa'
     and t.account_id = '51000000-0000-0000-0000-000000000002'),
  null, 'the person team keeps existing, role-less (a return finds it)');

select * from finish();
rollback;
