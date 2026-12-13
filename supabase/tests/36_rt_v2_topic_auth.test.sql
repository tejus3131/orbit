-- 0128: rt v2 — topic versions and receive-only data topics (card #283).
--
-- The data topics (board:<id>:<v>, workspace:<id>:<v>, user:<uid>) are
-- receive-only for browsers (ADR-0030 D1). The probes reproduce the two
-- realtime.messages checks the same way suite 16 does:
--   * can_send — a canary INSERT; a policy refusal raises, the plpgsql
--     exception block turns it into false
--   * can_read — a service-written canary row (postgres bypasses RLS,
--     as a persisted broadcast would), SELECTed back as the user
-- plus can_*_versions probes for realtime_topic_versions, which has no
-- write policy and no write grants at all.
--
-- Fixtures are supabase/seed.sql's: Mia (…003) is a member of Seed Alpha
-- (…000a) with explicit view access on Announcements (…0004) and edit
-- access on Roadmap (…0001); Olivia (…001) owns the workspace and the
-- board; Otto (…005) belongs to neither surface. Version rows are
-- seeded at 1 (the column default's value), then bumped mid-test to
-- prove an old topic name is refused. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(43);

-- ── the probes ────────────────────────────────────────────────────────
create function pg_temp.act_as(p_sub uuid, p_email text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated', 'email', p_email)::text, true);
$$;

create function pg_temp.can_send(p_topic text, p_extension text)
returns boolean language plpgsql as $$
declare v_ok boolean;
begin
  begin
    insert into realtime.messages (topic, extension, payload)
      values (p_topic, p_extension, '{"probe":true}');
    v_ok := true;
  exception when others then
    v_ok := false;
  end;
  return v_ok;
end $$;

create function pg_temp.can_read(p_topic text, p_extension text)
returns boolean language plpgsql as $$
declare v_count int;
begin
  select count(*) into v_count from realtime.messages
    where topic = p_topic and extension = p_extension;
  return v_count > 0;
end $$;

create function pg_temp.can_insert_versions()
returns boolean language plpgsql as $$
declare v_ok boolean;
begin
  begin
    insert into public.realtime_topic_versions (scope, scope_id, version)
      values ('board', '5eed0000-0000-4000-8003-000000000004', 99);
    v_ok := true;
  exception when others then
    v_ok := false;
  end;
  return v_ok;
end $$;

create function pg_temp.can_update_versions()
returns boolean language plpgsql as $$
declare v_ok boolean;
begin
  begin
    update public.realtime_topic_versions set version = 99
      where scope = 'board'
        and scope_id = '5eed0000-0000-4000-8003-000000000004';
    v_ok := true;
  exception when others then
    v_ok := false;
  end;
  return v_ok;
end $$;

create function pg_temp.can_delete_versions()
returns boolean language plpgsql as $$
declare v_ok boolean;
begin
  begin
    delete from public.realtime_topic_versions
      where scope = 'board'
        and scope_id = '5eed0000-0000-4000-8003-000000000004';
    v_ok := true;
  exception when others then
    v_ok := false;
  end;
  return v_ok;
end $$;

create function pg_temp.can_read_versions()
returns boolean language plpgsql as $$
declare v_count int;
begin
  begin
    select count(*) into v_count from public.realtime_topic_versions;
    return v_count > 0;
  exception when others then
    return false;
  end;
end $$;

grant execute on function pg_temp.act_as(uuid, text) to authenticated;
grant execute on function pg_temp.can_send(text, text) to authenticated, anon;
grant execute on function pg_temp.can_read(text, text) to authenticated;
grant execute on function pg_temp.can_insert_versions() to authenticated, anon;
grant execute on function pg_temp.can_update_versions() to authenticated, anon;
grant execute on function pg_temp.can_delete_versions() to authenticated, anon;
grant execute on function pg_temp.can_read_versions() to authenticated, anon;

-- Service-side fixtures, as postgres (RLS-bypassing, as the triggers and
-- a persisted broadcast would write). The final rollback removes them.
insert into public.realtime_topic_versions (scope, scope_id, version) values
  ('board', '5eed0000-0000-4000-8003-000000000004', 1),
  ('workspace', '5eed0000-0000-4000-8001-00000000000a', 1);

insert into realtime.messages (topic, extension, payload) values
  ('board:5eed0000-0000-4000-8003-000000000004:1', 'broadcast', '{"probe":true}'),
  ('board:5eed0000-0000-4000-8003-000000000004:2', 'broadcast', '{"probe":true}'),
  ('workspace:5eed0000-0000-4000-8001-00000000000a:1', 'broadcast', '{"probe":true}'),
  ('workspace:5eed0000-0000-4000-8001-00000000000a:2', 'broadcast', '{"probe":true}'),
  ('user:5eed0000-0000-4000-8000-000000000003', 'broadcast', '{"probe":true}');

set local role authenticated;

-- ── a member receives on the data topics of what they can see ─────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000004:1', 'broadcast'),
  'a member receives on the board topic at the current version');
select ok(
  pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000a:1', 'broadcast'),
  'a member receives on the workspace topic at the current version');
select ok(
  pg_temp.can_read('user:5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'a user receives on their own user topic');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000004:1', 'presence'),
  'only broadcast rides a data topic, never presence');

-- ── sends are refused on every data topic, for every role ────────────
select ok(
  not pg_temp.can_send('board:5eed0000-0000-4000-8003-000000000004:1', 'broadcast'),
  'a member cannot send on a board topic');
select ok(
  not pg_temp.can_send('workspace:5eed0000-0000-4000-8001-00000000000a:1', 'broadcast'),
  'a member cannot send on the workspace topic');
select ok(
  not pg_temp.can_send('user:5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'a user cannot send on their own user topic');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
select ok(
  pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000004:1', 'broadcast'),
  'the owner receives on their board topic');
select ok(
  not pg_temp.can_send('board:5eed0000-0000-4000-8003-000000000004:1', 'broadcast'),
  'an owner cannot send on a board topic');
select ok(
  not pg_temp.can_send('workspace:5eed0000-0000-4000-8001-00000000000a:1', 'broadcast'),
  'an owner cannot send on the workspace topic');
select ok(
  not pg_temp.can_send('user:5eed0000-0000-4000-8000-000000000001', 'broadcast'),
  'an owner cannot send on their own user topic');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_send('board:5eed0000-0000-4000-8003-000000000001:1', 'broadcast'),
  'an editor cannot send on the board topic they edit');

-- ── a non-member receives nothing ─────────────────────────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005', 'outsider@example.test');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000004:1', 'broadcast'),
  'a non-member cannot receive on a board topic');
select ok(
  not pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000a:1', 'broadcast'),
  'a non-member cannot receive on the workspace topic');
select ok(
  not pg_temp.can_read('user:5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'a non-member cannot receive on someone else''s user topic');

-- ── wrong version: the old topic name is dead ─────────────────────────
reset role;
update public.realtime_topic_versions set version = 2;
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000004:1', 'broadcast'),
  'the old board topic version is denied once the version bumps');
select ok(
  pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000004:2', 'broadcast'),
  'the member receives on the new board topic version');
select ok(
  not pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000a:1', 'broadcast'),
  'the old workspace topic version is denied once the version bumps');
select ok(
  pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000a:2', 'broadcast'),
  'the member receives on the new workspace topic version');

-- ── the versions table: readable only within access, never writable ──
select is(
  (select count(*) from public.realtime_topic_versions), 2::bigint,
  'a member reads exactly the version rows of the scopes they can access');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005', 'outsider@example.test');
select is(
  (select count(*) from public.realtime_topic_versions), 0::bigint,
  'a non-member cannot read any version row');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_insert_versions(),
  'an authenticated user cannot insert a version row');
select ok(
  not pg_temp.can_update_versions(),
  'an authenticated user cannot update a version row');
select ok(
  not pg_temp.can_delete_versions(),
  'an authenticated user cannot delete a version row');

-- ── a removed member is denied without raising ────────────────────────
reset role;
select public.end_membership('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003');
delete from public.board_access
  where team_id in (select t.id from public.teams t where t.kind = 'person' and t.account_id = '5eed0000-0000-4000-8000-000000000003');
set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_read('board:5eed0000-0000-4000-8003-000000000004:2', 'broadcast'),
  'a removed member is denied on the board topic even at the current version');
select ok(
  not pg_temp.can_read('workspace:5eed0000-0000-4000-8001-00000000000a:2', 'broadcast'),
  'a removed member is denied on the workspace topic even at the current version');

-- ── malformed and unknown topics: denied, never raised ────────────────
select is(public.realtime_topic_version_allows('board:not-a-uuid:1'),
  false, 'a board topic whose id is not a uuid is denied, not raised');
select is(public.realtime_topic_version_allows('board:5eed0000-0000-4000-8003-000000000004'),
  false, 'a board topic without its version is denied, not raised');
select is(public.realtime_topic_version_allows('board:5eed0000-0000-4000-8003-000000000004:'),
  false, 'a board topic with an empty version is denied, not raised');
select is(public.realtime_topic_version_allows('board:5eed0000-0000-4000-8003-000000000004:12345678901234567890'),
  false, 'a version too long for bigint is denied, not raised');
select is(public.realtime_topic_version_allows('board:5eed0000-0000-4000-8003-00000000000z:1'),
  false, 'a board topic with a non-hex id character is denied, not raised');
select is(public.realtime_topic_version_allows('workspace:not-a-uuid:1'),
  false, 'a workspace topic whose id is not a uuid is denied, not raised');
select is(public.realtime_topic_version_allows('user:not-a-uuid'),
  false, 'a user topic whose id is not a uuid is denied, not raised');
select is(public.realtime_topic_version_allows('bogus:5eed0000-0000-4000-8003-000000000004:1'),
  false, 'an unknown scope is denied');
select is(public.realtime_topic_version_allows('Board:5eed0000-0000-4000-8003-000000000004:1'),
  false, 'a topic with an uppercase scope is denied');
select is(public.realtime_topic_version_allows(''),
  false, 'an empty topic is denied, not raised');
select is(public.realtime_topic_version_allows('presence-board-5eed0000-0000-4000-8003-000000000004:1'),
  false, 'a browser topic is not a data topic: the gates are disjoint');
select ok(
  not pg_temp.can_send('board:not-a-uuid:1', 'broadcast'),
  'a malformed topic fails the write check quietly');
select ok(
  not pg_temp.can_read('board:not-a-uuid:1', 'broadcast'),
  'a malformed topic fails the read check quietly');

-- ── anon is granted nothing ───────────────────────────────────────────
set local role anon;
select ok(
  not pg_temp.can_insert_versions(),
  'anon cannot insert a version row');
select ok(
  not pg_temp.can_update_versions(),
  'anon cannot update a version row');
select ok(
  not pg_temp.can_delete_versions(),
  'anon cannot delete a version row');
select ok(
  not pg_temp.can_read_versions(),
  'anon cannot read version rows');

select * from finish();
rollback;
