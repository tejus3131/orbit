-- 0129: rt v2 — access removal raises topic versions (card #284).
--
-- One case per removal path in the card's matrix: the version rises, the
-- removed user's join on the OLD topic name is refused, and (where they
-- keep some access) the new name passes the gate while the old stays
-- dead for remaining members. Granting never bumps; a rotate notice with
-- no data rides the old topic; a failed or rolled-back removal leaves
-- the version untouched. Presence and relay version the same way (D5) —
-- the stored scope rows ('presence', 'relay') are what PR b's client
-- joins read; the browser grammar itself is unchanged in part a.
--
-- Fixtures are supabase/seed.sql's: Olivia (…001) owns Seed Alpha (…000a),
-- Adam (…002) is its admin, Mia (…003) a member (Roadmap edit, Private
-- edit, Announcements view, Platform-team admin), Vic (…004) a member
-- (Roadmap view, Announcements view), Otto (…005) a non-member, Bea (…006)
-- owns Seed Beta (…000b). The suite creates a scratch workspace C with
-- 50 boards for the bulk timing. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(75);

-- ── the probes ────────────────────────────────────────────────────────
create function pg_temp.act_as(p_sub uuid, p_email text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated', 'email', p_email)::text, true);
$$;

-- Reproduces the realtime.messages receive check the way suite 16/36 do:
-- a canary row written as the service, SELECTed back as the user.
create function pg_temp.can_read(p_topic text, p_extension text)
returns boolean language plpgsql as $$
declare v_count int;
begin
  select count(*) into v_count from realtime.messages
    where topic = p_topic and extension = p_extension;
  return v_count > 0;
end $$;

-- The scope's current version, with 0128's coalesce semantics.
create function pg_temp.ver(p_scope text, p_scope_id uuid)
returns bigint language sql as $$
  select coalesce((select version from public.realtime_topic_versions
    where scope = p_scope and scope_id = p_scope_id), 1)
$$;

create function pg_temp.board_topic(p_id uuid)
returns text language sql as $$
  select 'board:' || p_id || ':' || pg_temp.ver('board', p_id)
$$;

create function pg_temp.rot_count(p_topic text)
returns bigint language sql as $$
  select count(*) from realtime.messages where event = 'rotate' and topic = p_topic
$$;

-- The rotate payload carries the marker and realtime.send's own message
-- id — and NOTHING else (A2: no row data ever).
create function pg_temp.rotate_is_clean(p_topic text)
returns boolean language sql as $$
  select exists (
    select 1 from realtime.messages m
    where m.event = 'rotate' and m.topic = p_topic
      and m.payload->>'type' = 'rotate'
      and m.payload ? 'id'
      and (select count(*) from jsonb_object_keys(m.payload)) = 2
  )
$$;

create function pg_temp.can_insert_scope(p_scope text)
returns boolean language plpgsql as $$
declare v_ok boolean;
begin
  begin
    insert into public.realtime_topic_versions (scope, scope_id, version)
      values (p_scope, gen_random_uuid(), 1);
    v_ok := true;
  exception when others then
    v_ok := false;
  end;
  return v_ok;
end $$;

-- A removal that FAILS (the 0068 team-delete guard) must leave the
-- version exactly where it was.
create function pg_temp.failed_removal_leaves_version()
returns boolean language plpgsql as $$
declare v_before bigint;
begin
  v_before := pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000002');
  begin
    delete from public.teams where id = '5eed0000-0000-4000-8002-000000000001';
    return false; -- the guard should have refused
  exception when others then
    return pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000002') = v_before;
  end;
end $$;

grant execute on function pg_temp.act_as(uuid, text) to authenticated;
grant execute on function pg_temp.can_read(text, text) to authenticated;

-- The claims set by act_as persist for the transaction; the postgres-side
-- mutations below (owner-tier membership rows, the handover) need them
-- gone. auth.uid() reads sub — absent here, so it answers null.
create function pg_temp.clear_claims() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"postgres"}', true);
$$;

-- ── baseline ──────────────────────────────────────────────────────────
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000001'), 1::bigint,
  'a missing version row reads as version 1 (0128''s coalesce)');

-- ── granting never bumps (criterion: grant/re-grant does not raise) ──
insert into public.board_access (board_id, user_id, access)
values ('5eed0000-0000-4000-8003-000000000003', '5eed0000-0000-4000-8000-000000000004', 'edit');
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000003'), 1::bigint,
  'a grant does not raise the board version');
select is(
  pg_temp.ver('presence', '5eed0000-0000-4000-8003-000000000003'), 1::bigint,
  'a grant does not raise the presence version (D5)');

insert into public.board_access (board_id, user_id, access)
values ('5eed0000-0000-4000-8003-000000000003', '5eed0000-0000-4000-8000-000000000004', 'edit')
on conflict (board_id, user_id) do update set access = excluded.access;
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000003'), 1::bigint,
  'a re-grant of the same level does not raise the version');

update public.board_access set access = 'edit'
where board_id = '5eed0000-0000-4000-8003-000000000001'
  and user_id = '5eed0000-0000-4000-8000-000000000004';
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000001'), 1::bigint,
  'a grant increase (view to edit) does not raise the version');

insert into public.board_team_access (board_id, team_id, access)
values ('5eed0000-0000-4000-8003-000000000003', '5eed0000-0000-4000-8002-000000000001', 'edit');
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000003'), 1::bigint,
  'a team grant does not raise the version');

-- ── path: board_access DELETE ─────────────────────────────────────────
delete from public.board_access
where board_id = '5eed0000-0000-4000-8003-000000000001'
  and user_id = '5eed0000-0000-4000-8000-000000000003';
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000001'), 2::bigint,
  'board_access DELETE raises the board version');
select is(
  pg_temp.ver('presence', '5eed0000-0000-4000-8003-000000000001'), 2::bigint,
  'the board''s presence version rises with it (D5)');

insert into realtime.messages (topic, extension, payload)
values ('board:5eed0000-0000-4000-8003-000000000001:2', 'broadcast', '{"probe":true}');

set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000001:1', 'broadcast'),
  'the removed member''s join on the OLD board topic is refused');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000001:2', 'broadcast'),
  'the removed member is refused on the NEW topic too — their access is gone entirely');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004', 'viewer@example.test');
select ok(
  pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000001:2', 'broadcast'),
  'a remaining member receives on the new board topic');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000001:1', 'broadcast'),
  'a remaining member is refused on the old board topic');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005', 'outsider@example.test');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000001:2', 'broadcast'),
  'a non-member receives nothing on the new topic');
reset role;
select pg_temp.clear_claims();
select ok(
  pg_temp.rotate_is_clean('board:5eed0000-0000-4000-8003-000000000001:1'),
  'the rotate notice rides the OLD data topic with no data beyond the marker');

-- ── path: board_access UPDATE, grant reduced (edit → view) ────────────
update public.board_access set access = 'view'
where board_id = '5eed0000-0000-4000-8003-000000000003'
  and user_id = '5eed0000-0000-4000-8000-000000000003';
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000003'), 2::bigint,
  'the grant reduction (edit to view) raises the board version');

insert into realtime.messages (topic, extension, payload)
values ('board:5eed0000-0000-4000-8003-000000000003:2', 'broadcast', '{"probe":true}');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000003:2', 'broadcast'),
  'the demoted editor still receives at the new version — they keep view');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000003:1', 'broadcast'),
  'the demoted editor is refused on the old topic');
reset role;
select pg_temp.clear_claims();
select ok(
  pg_temp.rot_count('presence-board-5eed0000-0000-4000-8003-000000000003') > 0,
  'the presence topic rotated with the reduction (D5)');

-- ── path: board_team_access DELETE ────────────────────────────────────
delete from public.board_team_access
where board_id = '5eed0000-0000-4000-8003-000000000002'
  and team_id = '5eed0000-0000-4000-8002-000000000001';
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000002'), 2::bigint,
  'board_team_access DELETE raises the board version');

insert into realtime.messages (topic, extension, payload)
values ('board:5eed0000-0000-4000-8003-000000000002:2', 'broadcast', '{"probe":true}');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000002:1', 'broadcast'),
  'the team member is refused on the old topic after the team grant is removed');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000002:2', 'broadcast'),
  'the team member is refused on the new topic — no access remains');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
select ok(
  pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000002:2', 'broadcast'),
  'the workspace owner still receives on the new topic');
reset role;
select pg_temp.clear_claims();

-- ── path: board_team_access UPDATE, grant reduced (edit → view) ───────
insert into public.board_team_access (board_id, team_id, access)
values ('5eed0000-0000-4000-8003-000000000002', '5eed0000-0000-4000-8002-000000000001', 'edit');
update public.board_team_access set access = 'view'
where board_id = '5eed0000-0000-4000-8003-000000000002'
  and team_id = '5eed0000-0000-4000-8002-000000000001';
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000002'), 3::bigint,
  'the team-grant reduction raises the board version');

insert into realtime.messages (topic, extension, payload)
values ('board:5eed0000-0000-4000-8003-000000000002:3', 'broadcast', '{"probe":true}');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000002:3', 'broadcast'),
  'the team member keeps view at the new version');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000002:2', 'broadcast'),
  'the team member is refused on the previous topic');
reset role;
select pg_temp.clear_claims();

-- ── path: team_members DELETE ─────────────────────────────────────────
delete from public.team_members
where team_id = '5eed0000-0000-4000-8002-000000000001'
  and user_id = '5eed0000-0000-4000-8000-000000000003';
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000002'), 4::bigint,
  'removing the team seat raises the granted board''s version');

insert into realtime.messages (topic, extension, payload)
values ('board:5eed0000-0000-4000-8003-000000000002:4', 'broadcast', '{"probe":true}');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000002:3', 'broadcast'),
  'the departed seat is refused on the old topic');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000002:4', 'broadcast'),
  'the departed seat is refused on the new topic — the team grant no longer reaches them');
reset role;
select pg_temp.clear_claims();

-- A removal that FAILS (the 0068 guard: the team still holds Adam)
-- leaves the version exactly where it was.
select ok(
  pg_temp.failed_removal_leaves_version(),
  'a failed removal leaves the version unchanged (nothing leaks from the aborted statement)');

-- ── path: teams DELETE (cascades its board grants) ────────────────────
-- The 0068 guard requires an empty team: the remaining seat goes first
-- (each seat removal bumps the granted board), then the team delete
-- cascades the grant row and bumps again.
delete from public.team_members
where team_id = '5eed0000-0000-4000-8002-000000000001';
delete from public.teams
where id = '5eed0000-0000-4000-8002-000000000001';
select ok(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000002') > 4,
  'deleting the team rotates its granted boards through the cascades');
select ok(
  pg_temp.ver('presence', '5eed0000-0000-4000-8003-000000000002') > 4,
  'and the presence version with it (D5)');

insert into realtime.messages (topic, extension, payload)
select 'board:5eed0000-0000-4000-8003-000000000002:' || version, 'broadcast', '{"probe":true}'
from public.realtime_topic_versions
where scope = 'board' and scope_id = '5eed0000-0000-4000-8003-000000000002';
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_read(pg_temp.board_topic('5eed0000-0000-4000-8003-000000000002'), 'broadcast'),
  'the departed team''s member is refused on the current topic');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000002:4', 'broadcast'),
  'and on the last topic they were on');
reset role;
select pg_temp.clear_claims();

-- ── path: workspace_members DELETE, bulk (50 boards) + timing ─────────
insert into public.workspaces (id, name, slug, owner_id)
values ('5eed0000-0000-4000-8001-00000000000c', 'RT03 bulk', 'rt03-bulk',
        '5eed0000-0000-4000-8000-000000000001');
insert into public.workspace_members (workspace_id, user_id, role)
values ('5eed0000-0000-4000-8001-00000000000c', '5eed0000-0000-4000-8000-000000000004', 'member'),
       ('5eed0000-0000-4000-8001-00000000000c', '5eed0000-0000-4000-8000-000000000001', 'owner');
insert into public.boards (id, workspace_id, name, owner_id)
select ('5eed0000-0000-4000-8003-0000000c' || lpad(g::text, 4, '0'))::uuid,
       '5eed0000-0000-4000-8001-00000000000c', 'Bulk board ' || g,
       '5eed0000-0000-4000-8000-000000000001'
from generate_series(1, 50) g;
select is(
  pg_temp.ver('workspace', '5eed0000-0000-4000-8001-00000000000c'), 1::bigint,
  'the fresh workspace has no version row yet');

create temp table pg_temp.bulk_ms (ms numeric);
do $$
declare
  t0 timestamptz;
  t1 timestamptz;
begin
  t0 := clock_timestamp();
  delete from public.workspace_members
  where workspace_id = '5eed0000-0000-4000-8001-00000000000c'
    and user_id = '5eed0000-0000-4000-8000-000000000004';
  t1 := clock_timestamp();
  insert into pg_temp.bulk_ms values (extract(epoch from (t1 - t0)) * 1000);
end $$;
select is(
  (select count(*) from public.workspace_members
   where workspace_id = '5eed0000-0000-4000-8001-00000000000c'
     and user_id = '5eed0000-0000-4000-8000-000000000004'), 0::bigint,
  'the bulk removal completed (timing recorded in the PR body)');
select diag(format('bulk removal, workspace with 50 boards: %s ms',
  (select ms from pg_temp.bulk_ms)));

select is(
  pg_temp.ver('workspace', '5eed0000-0000-4000-8001-00000000000c'), 2::bigint,
  'the workspace version rises on the membership removal');
select is(
  pg_temp.ver('relay', '5eed0000-0000-4000-8001-00000000000c'), 2::bigint,
  'the relay version rises with it (D5)');
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-0000000c0001'), 2::bigint,
  'every board in the workspace rotates (first)');
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-0000000c0050'), 2::bigint,
  'every board in the workspace rotates (last)');
select is(
  pg_temp.ver('presence', '5eed0000-0000-4000-8003-0000000c0001'), 2::bigint,
  'and each board''s presence version rises (D5)');

insert into realtime.messages (topic, extension, payload)
values ('workspace:5eed0000-0000-4000-8001-00000000000c:2', 'broadcast', '{"probe":true}');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004', 'viewer@example.test');
select ok(
  not pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000c:1', 'broadcast'),
  'the removed member is refused on the old workspace topic');
select ok(
  not pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000c:2', 'broadcast'),
  'the removed member is refused on the new workspace topic — no access remains');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
select ok(
  pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000c:2', 'broadcast'),
  'the owner still receives on the new workspace topic');
reset role;
select pg_temp.clear_claims();
select ok(
  pg_temp.rotate_is_clean('workspace:5eed0000-0000-4000-8001-00000000000c:1'),
  'the workspace rotate notice rides the old topic data-less');
select ok(
  pg_temp.rot_count('ws-relay-5eed0000-0000-4000-8001-00000000000c') > 0,
  'the relay topic rotated too (D5)');

-- ── path: workspace_members role change, demotion ─────────────────────
update public.workspace_members set role = 'member'
where workspace_id = '5eed0000-0000-4000-8001-00000000000a'
  and user_id = '5eed0000-0000-4000-8000-000000000002';
select is(
  pg_temp.ver('workspace', '5eed0000-0000-4000-8001-00000000000a'), 2::bigint,
  'the demoting role change (admin to member) raises the workspace version');
select is(
  pg_temp.ver('relay', '5eed0000-0000-4000-8001-00000000000a'), 2::bigint,
  'the relay version rises with the demotion (D5)');
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000001'), 3::bigint,
  'the demotion sweeps every board in the workspace (Roadmap was at 2)');

insert into realtime.messages (topic, extension, payload)
values ('workspace:5eed0000-0000-4000-8001-00000000000a:2', 'broadcast', '{"probe":true}'),
       ('board:5eed0000-0000-4000-8003-000000000001:3', 'broadcast', '{"probe":true}');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000002', 'admin@example.test');
select ok(
  pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000a:2', 'broadcast'),
  'the demoted admin keeps the workspace topic — still a member');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000001:2', 'broadcast'),
  'the demoted admin is refused on the old board topic — the edit-everywhere rung is gone');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000001:3', 'broadcast'),
  'the demoted admin is refused on the new board topic — no board grant remains');
reset role;
select pg_temp.clear_claims();

update public.workspace_members set role = 'admin'
where workspace_id = '5eed0000-0000-4000-8001-00000000000a'
  and user_id = '5eed0000-0000-4000-8000-000000000002';
select is(
  pg_temp.ver('workspace', '5eed0000-0000-4000-8001-00000000000a'), 2::bigint,
  'a promotion (member to admin) grants and does not raise the version');

-- ── path: boards.owner_id change (the 0112 handover) ──────────────────
insert into public.boards (id, workspace_id, name, owner_id)
values ('5eed0000-0000-4000-8003-000000000009', '5eed0000-0000-4000-8001-00000000000a',
        'Handover', '5eed0000-0000-4000-8000-000000000004');
insert into realtime.messages (topic, extension, payload)
values ('board:5eed0000-0000-4000-8003-000000000009:1', 'broadcast', '{"probe":true}');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004', 'viewer@example.test');
select ok(
  pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000009:1', 'broadcast'),
  'the creator receives before the handover (version 1)');
reset role;
select pg_temp.clear_claims();

select set_config('orbit.board_owner_handover', 'on', true);
update public.boards set owner_id = '5eed0000-0000-4000-8000-000000000001'
where id = '5eed0000-0000-4000-8003-000000000009';
select set_config('orbit.board_owner_handover', '', true);

select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000009'), 2::bigint,
  'the creator-pointer handover raises the board version');
select is(
  pg_temp.ver('presence', '5eed0000-0000-4000-8003-000000000009'), 2::bigint,
  'and the presence version (D5)');

insert into realtime.messages (topic, extension, payload)
values ('board:5eed0000-0000-4000-8003-000000000009:2', 'broadcast', '{"probe":true}');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004', 'viewer@example.test');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000009:1', 'broadcast'),
  'the departed creator is refused on the old topic');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000009:2', 'broadcast'),
  'the departed creator is refused on the new topic — a member with no grant keeps nothing');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
select ok(
  pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000009:2', 'broadcast'),
  'the new owner receives on the new topic');
reset role;
select pg_temp.clear_claims();

-- ── path: account deletion (the profile cascades) ─────────────────────
delete from auth.users where id = '5eed0000-0000-4000-8000-000000000003';
select ok(
  pg_temp.ver('workspace', '5eed0000-0000-4000-8001-00000000000a') > 2,
  'account deletion raises the workspace version through the cascades');
select ok(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000001') > 3,
  'and every board topic in their workspaces');
select is(
  pg_temp.ver('workspace', '5eed0000-0000-4000-8001-00000000000b'), 2::bigint,
  'across every workspace the account belonged to');

insert into realtime.messages (topic, extension, payload)
values ('workspace:5eed0000-0000-4000-8001-00000000000b:2', 'broadcast', '{"probe":true}');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000006', 'beta@example.test');
select ok(
  pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000b:2', 'broadcast'),
  'a remaining member of the other workspace receives at the new version');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000a:2', 'broadcast'),
  'the deleted account is refused everywhere');
reset role;
select pg_temp.clear_claims();

-- ── the dead-scope guard: a workspace DELETE cascades quietly ─────────
-- The 0119 guard lets a workspace go when only its owner remains. A
-- scratch owner-only workspace, deleted with its owner's account, must
-- cascade its membership without creating any version row for the dead
-- scope (the helper's skip, the 0032 pattern).
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change, email_change_token_new
) values (
  '5eed0000-0000-4000-8000-000000000007',
  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  'rt03-dead-scope@example.test', '', now(), now(), now(),
  '{"provider":"email","providers":["email"]}', '{}'::jsonb, '', '', '', '');
insert into public.workspaces (id, name, slug, owner_id)
values ('5eed0000-0000-4000-8001-00000000000d', 'RT03 scratch', 'rt03-scratch',
        '5eed0000-0000-4000-8000-000000000007');
insert into public.workspace_members (workspace_id, user_id, role)
values ('5eed0000-0000-4000-8001-00000000000d', '5eed0000-0000-4000-8000-000000000007', 'owner');

delete from auth.users where id = '5eed0000-0000-4000-8000-000000000007';
select is(
  (select count(*) from public.realtime_topic_versions
   where scope = 'workspace'
     and scope_id = '5eed0000-0000-4000-8001-00000000000d'), 0::bigint,
  'a workspace deletion cascades its memberships without creating a version row for the dead scope');
select is(
  (select count(*) from public.realtime_topic_versions
   where scope = 'relay'
     and scope_id = '5eed0000-0000-4000-8001-00000000000d'), 0::bigint,
  'same for the relay scope');

-- ── a rolled-back removal raises nothing (subtransaction) ─────────────
create temp table pg_temp.an_ver (v bigint);
insert into pg_temp.an_ver
select pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000004');
savepoint rt03_s1;
delete from public.board_access
where board_id = '5eed0000-0000-4000-8003-000000000004'
  and user_id = '5eed0000-0000-4000-8000-000000000004';
rollback to savepoint rt03_s1;
select is(
  pg_temp.ver('board', '5eed0000-0000-4000-8003-000000000004'),
  (select v from pg_temp.an_ver),
  'a rolled-back removal raises nothing — the version is unchanged');
select is(
  pg_temp.rot_count('board:5eed0000-0000-4000-8003-000000000004:' || (select v from pg_temp.an_ver)),
  0::bigint,
  'and no rotate notice escapes the rollback');

-- ── the presence/relay version rows are readable within access (D5) ───
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
select ok(
  (select count(*) from public.realtime_topic_versions where scope = 'presence') > 0,
  'a member reads the presence version rows of their scopes (part b can learn the version to join)');
select ok(
  (select count(*) from public.realtime_topic_versions where scope = 'relay') > 0,
  'a member reads the relay version rows of their scopes');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005', 'outsider@example.test');
select is(
  (select count(*) from public.realtime_topic_versions where scope = 'presence'), 0::bigint,
  'a non-member reads no presence version rows');
select is(
  (select count(*) from public.realtime_topic_versions where scope = 'relay'), 0::bigint,
  'a non-member reads no relay version rows');
reset role;
select pg_temp.clear_claims();

-- ── the scope check: presence/relay admitted, the rest unchanged ──────
select ok(
  pg_temp.can_insert_scope('presence'),
  'the presence scope is admitted by the constraint');
select ok(
  pg_temp.can_insert_scope('relay'),
  'the relay scope is admitted by the constraint');
select ok(
  pg_temp.can_insert_scope('user'),
  'the data scopes keep their constraint shape');
select ok(
  not pg_temp.can_insert_scope('bogus'),
  'the scope check still refuses unknown scopes');

select * from finish();
rollback;
