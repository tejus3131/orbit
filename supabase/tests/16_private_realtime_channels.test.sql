-- 0102: browser channels are private and authorized by RLS (card #133).
--
-- The policies on realtime.messages are the join gate for every private
-- browser channel: the realtime server runs a rolled-back query per
-- feature — an INSERT (the with-check policy) to authorize sending, a
-- SELECT (the using policy) to authorize receiving. These probes
-- reproduce both checks the same way:
--   * can_send — a canary INSERT; a policy refusal raises, the plpgsql
--     exception block turns it into false (a successful canary rides in
--     the transaction and is discarded by the final ROLLBACK — savepoints
--     are transaction commands, not function statements)
--   * can_read — a service-written canary row (postgres bypasses RLS,
--     as a persisted broadcast would), SELECTed back as the user
-- A user that fails both cannot join the topic.
--
-- Fixtures are supabase/seed.sql's: Mia is a member of Seed Alpha
-- (…000a) with explicit view access on Announcements (…0004), Vic is a
-- view-only member of the same board, Olivia owns the workspace, Otto
-- and Bea belong to neither surface. Runs as authenticated after the
-- service canaries (02_rls's JWT-claims pattern, suite 13's act_as).
-- The anon probe drops to `anon` at the end (authenticated is a member
-- of anon, so the switch is legal) — nothing needs postgres after it.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(23);

-- ── the probes ────────────────────────────────────────────────────────
-- One authenticated session; act_as swaps the acting user (the JWT
-- claims the membership helpers and the policies read).
create function pg_temp.act_as(p_sub uuid, p_email text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated', 'email', p_email)::text, true);
$$;

-- The write check, as the joining user. A policy refusal raises
-- insufficient_privilege; the exception block (its own subtransaction)
-- turns every failure into a quiet false — the malformed-topic rule.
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

-- The read check, as the joining user, over a canary row the service
-- wrote (RLS-bypassing, as a persisted broadcast would be).
create function pg_temp.can_read(p_topic text, p_extension text)
returns boolean language plpgsql as $$
declare v_count int;
begin
  select count(*) into v_count from realtime.messages
    where topic = p_topic and extension = p_extension;
  return v_count > 0;
end $$;

grant execute on function pg_temp.act_as(uuid, text) to authenticated;
grant execute on function pg_temp.can_send(text, text) to authenticated, anon;
grant execute on function pg_temp.can_read(text, text) to authenticated;

-- Service-side canaries for the read checks (one per probed topic and
-- extension), written as postgres — bypassing RLS the way a persisted
-- broadcast would. The final rollback removes them.
insert into realtime.messages (topic, extension, payload) values
  ('presence-board-5eed0000-0000-4000-8003-000000000004', 'broadcast', '{"probe":true}'),
  ('presence-board-5eed0000-0000-4000-8003-000000000004', 'presence', '{"probe":true}'),
  ('ws-relay-5eed0000-0000-4000-8001-00000000000a', 'broadcast', '{"probe":true}'),
  ('tag-events:5eed0000-0000-4000-8001-00000000000a', 'broadcast', '{"probe":true}'),
  ('theme-5eed0000-0000-4000-8000-000000000003', 'broadcast', '{"probe":true}');

set local role authenticated;

-- ── board topics: any effective access, view-only included ────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000004', 'broadcast'),
  'a board member can send on the board topic');
select ok(
  pg_temp.can_read('presence-board-5eed0000-0000-4000-8003-000000000004', 'broadcast'),
  'a board member can receive on the board topic');
select ok(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000004', 'presence'),
  'presence on the board topic is authorized for a member');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004', 'viewer@example.test');
select ok(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000004', 'presence'),
  'a view-only member still sends presence (a viewing signal, not a write)');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
select ok(
  pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000001', 'broadcast'),
  'the workspace owner reaches every workspace board topic');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005', 'outsider@example.test');
select ok(
  not pg_temp.can_send('presence-board-5eed0000-0000-4000-8003-000000000004', 'broadcast'),
  'a non-member cannot send on a board topic');
select ok(
  not pg_temp.can_read('presence-board-5eed0000-0000-4000-8003-000000000004', 'broadcast'),
  'a non-member cannot receive on a board topic');

-- ── workspace topics: membership decides ──────────────────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  pg_temp.can_send('ws-relay-5eed0000-0000-4000-8001-00000000000a', 'broadcast'),
  'a workspace member can send on the relay topic');
select ok(
  pg_temp.can_read('ws-relay-5eed0000-0000-4000-8001-00000000000a', 'broadcast'),
  'a workspace member can receive on the relay topic');
select ok(
  pg_temp.can_send('tag-events:5eed0000-0000-4000-8001-00000000000a', 'broadcast'),
  'the tag feed topic follows the same workspace membership');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005', 'outsider@example.test');
select ok(
  not pg_temp.can_send('ws-relay-5eed0000-0000-4000-8001-00000000000a', 'broadcast'),
  'a non-member cannot send on the workspace relay');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000006', 'beta@example.test');
select ok(
  not pg_temp.can_send('ws-relay-5eed0000-0000-4000-8001-00000000000a', 'broadcast'),
  'another workspace member cannot cross into the relay');

-- ── a user's own topic: that user only ────────────────────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  pg_temp.can_send('theme-5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'the owner of a user topic can send on it');
select ok(
  pg_temp.can_read('theme-5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'the owner of a user topic can receive on it');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
select ok(
  not pg_temp.can_send('theme-5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'another user cannot send on someone else''s topic');
select ok(
  not pg_temp.can_read('theme-5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'another user cannot receive on someone else''s topic');

-- ── malformed and unknown topics: denied, never raised ───────────────
select is(public.realtime_topic_allows('presence-board-'),
  false, 'a topic without its id is denied, not raised');
select is(public.realtime_topic_allows('presence-board-not-a-uuid'),
  false, 'a topic whose id is not a uuid is denied, not raised');
select is(public.realtime_topic_allows('ws-relay-5eed0000-0000-4000-8001-00000000000z'),
  false, 'a topic with a non-hex id character is denied, not raised');
select is(public.realtime_topic_allows('tag-events:zzz'),
  false, 'a malformed tag topic is denied, not raised');
select is(public.realtime_topic_allows('inbox'),
  false, 'an unknown topic shape is denied');
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  not pg_temp.can_send('presence-board-not-a-uuid', 'broadcast'),
  'a malformed topic fails the write check quietly');

-- ── anon is granted nothing ───────────────────────────────────────────
set local role anon;
select ok(
  not pg_temp.can_send('ws-relay-5eed0000-0000-4000-8001-00000000000a', 'broadcast'),
  'an unauthenticated client cannot send on any topic');

select * from finish();
rollback;
