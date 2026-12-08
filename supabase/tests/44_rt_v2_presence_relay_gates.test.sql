-- 0136: rt v2 — the browser gate admits versioned presence/relay topics
-- (card #284 part b, ADR-0030 D5).
--
-- The join gate (realtime_topic_allows, 0102) now knows both grammars:
-- the versioned names presence-board-<uuid>:<v> / ws-relay-<uuid>:<v>
-- pass ONLY at the current version (0128's coalesce: a missing row reads
-- as version 1), and the unversioned names STAY admitted for this
-- release (the grace window — an open tab on the old bundle must keep
-- working until #296 removes them). One case per acceptance row:
-- current-version join admitted, stale-version join refused after a real
-- removal (never a direct rt_bump call — EXECUTE is revoked; the bump
-- rides the removal transaction, A4), unversioned grace, no-access
-- refused, malformed refused-not-raised, and the gates stay disjoint.
--
-- Fixtures are supabase/seed.sql's: Olivia (…001) owns Seed Alpha (…000a),
-- Mia (…003) is a member (Roadmap …0001 edit, Announcements …0004 view),
-- Vic (…004) a member (Roadmap view, Announcements view), Otto (…005)
-- belongs to neither surface. The bumps here are REAL removals: Mia's
-- Roadmap board_access row (bumps presence …0001 to 2) and Vic's
-- workspace_members row (bumps relay …000a to 2 and sweeps every Alpha
-- board's presence). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

-- ── the probes ────────────────────────────────────────────────────────
create function pg_temp.act_as(p_sub uuid, p_email text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated', 'email', p_email)::text, true);
$$;

create function pg_temp.clear_claims() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"postgres"}', true);
$$;

-- The write check, as the joining user (0102's with-check policy).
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

-- The read check, as the joining user, over a service-written canary.
create function pg_temp.can_read(p_topic text, p_extension text)
returns boolean language plpgsql as $$
declare v_count int;
begin
  select count(*) into v_count from realtime.messages
    where topic = p_topic and extension = p_extension;
  return v_count > 0;
end $$;

-- The scope's current version, 0128's coalesce semantics.
create function pg_temp.ver(p_scope text, p_scope_id uuid)
returns bigint language sql as $$
  select coalesce((select version from public.realtime_topic_versions
    where scope = p_scope and scope_id = p_scope_id), 1)
$$;

create function pg_temp.presence_topic(p_id uuid, p_ver bigint default null)
returns text language sql as $$
  select 'presence-board-' || p_id || ':' || coalesce(p_ver, pg_temp.ver('presence', p_id))
$$;

create function pg_temp.relay_topic(p_id uuid, p_ver bigint default null)
returns text language sql as $$
  select 'ws-relay-' || p_id || ':' || coalesce(p_ver, pg_temp.ver('relay', p_id))
$$;

grant execute on function pg_temp.act_as(uuid, text) to authenticated;
grant execute on function pg_temp.can_send(text, text) to authenticated, anon;
grant execute on function pg_temp.can_read(text, text) to authenticated;

-- ── baseline: no version rows exist yet, so :1 IS the current version ─
-- Service canaries for the read probes (RLS-bypassing, as a persisted
-- broadcast would be).
insert into realtime.messages (topic, extension, payload) values
  (pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000004', 1), 'broadcast', '{"probe":true}'),
  (pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000004', 1), 'presence', '{"probe":true}'),
  (pg_temp.relay_topic('5eed0000-0000-4000-8001-00000000000a', 1), 'broadcast', '{"probe":true}');

set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003'::uuid, 'member@example.test');

select ok(
  pg_temp.can_send(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000004', 1), 'broadcast'),
  'Mia joins the versioned presence topic at the coalesced current version 1');
select ok(
  pg_temp.can_send(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000004', 1), 'presence'),
  'the versioned presence topic admits the presence extension too (the sync feature)');
select is(
  pg_temp.can_read(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000004', 1), 'broadcast'),
  true,
  'Mia receives on the versioned presence topic at the current version');
select ok(
  pg_temp.can_send(pg_temp.relay_topic('5eed0000-0000-4000-8001-00000000000a', 1), 'broadcast'),
  'Mia joins the versioned relay topic at the coalesced current version 1');
select is(
  pg_temp.can_read(pg_temp.relay_topic('5eed0000-0000-4000-8001-00000000000a', 1), 'broadcast'),
  true,
  'Mia receives on the versioned relay topic at the current version');
select ok(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000004', 'broadcast')
    and pg_temp.can_send('ws-relay-5eed0000-0000-4000-8001-00000000000a', 'broadcast'),
  'grace: the unversioned names stay admitted for old-bundle tabs');
select is(
  pg_temp.can_read(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000004', 1), 'presence'),
  true,
  'a view-only member watches presence on the versioned topic (viewing signal, 0102)');

-- ── a real removal bumps the presence version; the old join dies ──────
-- Mia's Roadmap access ends (as the service — the claims must be gone
-- for the postgres-side statement); Vic keeps her view.
reset role;
select pg_temp.clear_claims();
delete from public.board_access
  where board_id = '5eed0000-0000-4000-8003-000000000001'
    and team_id in (select t.id from public.teams t where t.kind = 'person' and t.account_id = '5eed0000-0000-4000-8000-000000000003');

insert into realtime.messages (topic, extension, payload) values
  (pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000001', 2), 'broadcast', '{"probe":true}');

set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004'::uuid, 'viewer@example.test');

select is(
  pg_temp.can_send(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000001', 1), 'broadcast'),
  false,
  'after the bump the OLD versioned presence join is refused');
select ok(
  pg_temp.can_send(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000001', 2), 'broadcast'),
  'a remaining member joins at the NEW version');
select is(
  pg_temp.can_read(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000001', 2), 'broadcast'),
  true,
  'a remaining member receives at the NEW version');
select ok(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000001', 'broadcast'),
  'grace holds after a bump: the unversioned presence name stays admitted');

-- ── a membership removal bumps the relay AND sweeps the boards' presence
-- NOTE the bump arithmetic: the departed member's OWN board_access rows
-- (0001 view, 0004 view) are removed by clear_departed_member_access
-- (0108) in the same statement, and each of those deletes fires 0129's
-- board_access bump ON TOP of the workspace_members sweep — a swept
-- board the departed could see takes TWO bumps. The suite therefore
-- never hardcodes the swept version: it probes the dynamic current
-- version (suite 37's pattern) for the join, and pins the rotation
-- itself with a > 1 check.
reset role;
select pg_temp.clear_claims();
select public.end_membership('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004');

insert into realtime.messages (topic, extension, payload) values
  (pg_temp.relay_topic('5eed0000-0000-4000-8001-00000000000a', 2), 'broadcast', '{"probe":true}');

set local role authenticated;
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003'::uuid, 'member@example.test');

select is(
  pg_temp.can_send(pg_temp.relay_topic('5eed0000-0000-4000-8001-00000000000a', 1), 'broadcast'),
  false,
  'after the membership removal the OLD versioned relay join is refused');
select ok(
  pg_temp.can_send(pg_temp.relay_topic('5eed0000-0000-4000-8001-00000000000a', 2), 'broadcast'),
  'a remaining member joins the relay at the NEW version');
select is(
  pg_temp.can_read(pg_temp.relay_topic('5eed0000-0000-4000-8001-00000000000a', 2), 'broadcast'),
  true,
  'a remaining member receives on the relay at the NEW version');
select ok(
  pg_temp.can_send('ws-relay-5eed0000-0000-4000-8001-00000000000a', 'broadcast'),
  'grace holds after a bump: the unversioned relay name stays admitted');
select ok(
  pg_temp.can_send(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000004'), 'broadcast'),
  'a remaining member joins the swept presence topic at its CURRENT version (D5)');
select ok(
  pg_temp.ver('presence', '5eed0000-0000-4000-8003-000000000004') > 1,
  'the sweep rotated Announcements'' presence with the membership (D5)');
select is(
  pg_temp.can_send(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000004', 1), 'broadcast'),
  false,
  'Announcements'' pre-sweep version no longer passes');

-- ── no access: refused under both grammars ────────────────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005'::uuid, 'outsider@example.test');
select is(
  pg_temp.can_send(pg_temp.presence_topic('5eed0000-0000-4000-8003-000000000004', 2), 'broadcast'),
  false,
  'a non-member is refused the versioned presence topic');
select is(
  pg_temp.can_send(pg_temp.relay_topic('5eed0000-0000-4000-8001-00000000000a', 2), 'broadcast'),
  false,
  'a non-member is refused the versioned relay topic');
select is(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000004', 'broadcast')
    and pg_temp.can_send('ws-relay-5eed0000-0000-4000-8001-00000000000a', 'broadcast'),
  false,
  'a non-member is refused the unversioned names too');

-- ── malformed versioned topics: denied, never raised ──────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003'::uuid, 'member@example.test');
select is(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000004:abc', 'broadcast'),
  false,
  'a non-numeric version is denied, not raised');
select is(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000004:', 'broadcast'),
  false,
  'an empty version is denied, not raised');
select is(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000004:12345678901234567890', 'broadcast'),
  false,
  'a version too long for bigint is denied, not raised');
select is(
  pg_temp.can_send('WS-relay-5eed0000-0000-4000-8001-00000000000a:1', 'broadcast'),
  false,
  'an uppercase prefix is denied');
select is(
  pg_temp.can_send('ws-relay-5eed0000-0000-4000-8001-00000000000a:1:2', 'broadcast'),
  false,
  'a doubly-versioned topic is denied');

-- ── the gates stay disjoint (A1; suite 36's pin, re-stated) ───────────
select is(
  public.realtime_topic_version_allows('ws-relay-5eed0000-0000-4000-8001-00000000000a:2'),
  false,
  'the versioned relay topic is NOT a data topic: the v2 gate still refuses it');

select * from finish();
rollback;
