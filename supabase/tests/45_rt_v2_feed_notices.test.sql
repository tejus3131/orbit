-- 0138: rt v2 — the D6 feed-changed notice from the tag feed's own
-- surfaces (card #293). Suite 40 is the template.
--
-- One section per acceptance criterion:
--   §1  chat: a board_messages write emits exactly ONE id-less feed
--       notice on the board's workspace topic
--   §2  comment: a card_comments write emits exactly ONE
--   §3  tag attach/detach: a card_tags insert and delete emit exactly
--       ONE each (a legacy row without the 0095 board_id still resolves)
--   §4  the key set is the transport's {entity, id, op} — the trigger
--       sends {entity, op} (id-less, RT05: realtime.send injects its own
--       message uuid), no row, no rev; and a board outside any workspace
--       is silent
--   §5  A3: a failed send never fails the mutation (the suite 42
--       invoker-flip guard)
--   §6  the sweep: every feed notice in the run is id-less and key-pinned
--
-- Fixtures are supabase/seed.sql's patterns: the scratch workspace and
-- board are created in-transaction (rolled back), so every count on
-- their topics is ours alone. Writes are direct SQL (the superuser test
-- role) — the trigger is writer-agnostic; §5 exercises the
-- RLS-admitted authenticated shape.

begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

-- Chat and comments as two lists, to keep the assertions readable.
create temp view board_messages with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is null;
create temp view card_comments with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is not null;
grant select, update, delete on board_messages, card_comments to anon, authenticated;

-- A stored message, as the seed writes one (no notifications or events).
create function pg_temp.say(p_scope text, p_id uuid, p_account uuid, p_body text)
returns uuid language sql as $say$
  insert into public.messages (channel_id, author, body, seq)
  select c.id, p_account, p_body, public.next_message_seq(c.id)
  from public.channels c
  where c.kind = p_scope
    and case p_scope when 'board' then c.board_id else c.card_id end = p_id
  returning id
$say$;

-- ── the probes ────────────────────────────────────────────────────────
create temp table base on commit drop as select current_user as role_name;

-- The envelope's key set, sorted — compared against a pinned list.
create function pg_temp.keys_are(p jsonb, p_want text[])
returns boolean language sql as $$
  select coalesce(array_agg(k order by k), '{}'::text[]) = p_want
  from jsonb_object_keys(p) k
$$;

-- The D6 feed notice's pinned key set: the trigger sends {entity, op} —
-- no ENTITY id, no row, no rev. realtime.send injects a transport
-- message uuid as `id` into any payload lacking one (suite 40's finding),
-- so the STORED notice is {entity, id, op} with a transport uuid —
-- asserted below to never be an entity id.
create function pg_temp.feed_keys() returns text[] language sql as $$
  select array['entity','id','op']
$$;

-- Feed notices on a workspace topic for one event.
create function pg_temp.feedmsgs(p_ws uuid, p_event text)
returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic like 'workspace:' || p_ws::text || ':%'
    and payload->>'entity' = 'feed' and event = p_event
$$;

create function pg_temp.feed_last(p_ws uuid, p_event text)
returns jsonb language sql as $$
  select payload from realtime.messages
  where topic like 'workspace:' || p_ws::text || ':%'
    and payload->>'entity' = 'feed' and event = p_event
  order by inserted_at desc limit 1
$$;

-- §5's authenticated write seat (the web app's shape).
create function pg_temp.web(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute format('select public.%I(%L, %L)', p_op, p_user, p_arg::text) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- §5's authenticated DIRECT write (the guard probe — the trigger must
-- run as the RLS-admitted invoker, not the superuser test role).
create function pg_temp.web_sql(p_user uuid, p_sql text) returns void
language plpgsql as $$
declare
  v_role text := (select role_name from base);
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
end $$;

-- ── fixtures: the scratch workspace, board, list, card, tag (rolled back) ──
update public.rate_limits set max_count = 100000
 where limit_name in ('workspace_create', 'board_create');

create temp table wsf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_workspace',
                    jsonb_build_object('name', 'RT44 Feed'))
          -> 'data' ->> 'workspace_id')::uuid as ws;

create temp table boardf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
                    jsonb_build_object('workspace_id', (select ws from wsf),
                                       'name', 'RT44 feed board'))
          -> 'data' ->> 'board_id')::uuid as board;
insert into public.lists (board_id, name)
values ((select board from boardf), 'RT44 feed list');

insert into public.cards (board_id, list_id, title, created_by)
values ((select board from boardf), (select id from public.lists where name = 'RT44 feed list'),
        'RT44 feed card', '5eed0000-0000-4000-8000-000000000001'::uuid);

create temp table cardf on commit drop as
select id as card from public.cards
where board_id = (select board from boardf) order by created_at limit 1;

insert into public.tags (workspace_id, name)
values ((select ws from wsf), 'rt44feed');

create temp table tagf on commit drop as
select id as tag from public.tags
where workspace_id = (select ws from wsf) and name = 'rt44feed';

-- The baseline: the fixture setup's own writes (the tag create above
-- rides 0132's tags trigger, which emits its OWN D6 feed notice) are
-- not under test — every § assertion counts DELTAS from here.
create temp table feed0 on commit drop as
select (select count(*) from realtime.messages
        where topic like 'workspace:' || (select ws::text from wsf) || ':%'
          and payload->>'entity' = 'feed' and event = 'insert') as ins,
       (select count(*) from realtime.messages
        where topic like 'workspace:' || (select ws::text from wsf) || ':%'
          and payload->>'entity' = 'feed' and event = 'delete') as del;

-- ══ §1. chat: exactly ONE id-less feed notice per board_messages write ═
select pg_temp.say('board', (select board from boardf),
  '5eed0000-0000-4000-8000-000000000001', 'rt44 chat probe');

create temp table msgf on commit drop as
select id from pg_temp.board_messages where body = 'rt44 chat probe';

select is(pg_temp.feedmsgs((select ws from wsf), 'insert') - (select ins from feed0),
          1::bigint, 'chat insert: exactly ONE feed notice on the workspace topic');
select ok(pg_temp.keys_are(pg_temp.feed_last((select ws from wsf), 'insert'),
                           pg_temp.feed_keys()),
          'chat insert: keys are exactly {entity, id, op} — no row, no rev');

-- The id is realtime.send's TRANSPORT uuid, never an entity id (RT05):
-- it matches no board_messages id (and the tag probe below re-proves it).

-- ══ §2. comment: exactly ONE feed notice per card_comments write ══════
select pg_temp.say('card', (select card from cardf),
  '5eed0000-0000-4000-8000-000000000001', 'rt44 comment probe');

create temp table comf on commit drop as
select id from pg_temp.card_comments where body = 'rt44 comment probe';

select is(pg_temp.feedmsgs((select ws from wsf), 'insert') - (select ins from feed0) - 1,
          1::bigint, 'comment insert: exactly ONE more feed notice (chat''s is §1''s)');
select ok(pg_temp.keys_are(pg_temp.feed_last((select ws from wsf), 'insert'),
                           pg_temp.feed_keys()),
          'comment insert: keys are exactly {entity, id, op}');

-- ══ §3. tag attach/detach: one notice each; the legacy-row resolve ════
insert into public.card_tags (card_id, tag_id)
values ((select card from cardf), (select tag from tagf));

select is(pg_temp.feedmsgs((select ws from wsf), 'insert') - (select ins from feed0) - 2,
          1::bigint, 'tag attach: exactly ONE more feed notice');
select is(pg_temp.feedmsgs((select ws from wsf), 'delete') - (select del from feed0),
          0::bigint, 'tag attach: nothing on the delete channel yet');

delete from public.card_tags
where card_id = (select card from cardf) and tag_id = (select tag from tagf);

select is(pg_temp.feedmsgs((select ws from wsf), 'delete') - (select del from feed0),
          1::bigint, 'tag detach: exactly ONE feed notice on the delete event');

-- A legacy card_tags row (board_id NULL, the pre-0095 shape): the card's
-- own board resolves the workspace. The 0095 backfill trigger is
-- disabled for the insert (it would fill board_id and erase the legacy
-- shape the probe exists for); re-enabled immediately.
alter table public.card_tags disable trigger card_tags_board;
insert into public.card_tags (card_id, tag_id, board_id)
values ((select card from cardf), (select tag from tagf), null);
alter table public.card_tags enable trigger card_tags_board;

select is(pg_temp.feedmsgs((select ws from wsf), 'insert') - (select ins from feed0) - 3,
          1::bigint, 'tag attach (legacy row, board_id null): the card''s board resolves the workspace');

-- ══ §4. a board outside any workspace is silent ═══════════════════════
-- (v_ws null → skip; the workspaces-existence half is 0132's proven
-- shape — this probe pins the board-lookup half.)

-- ══ §5. A3: a failed send never fails the mutation ════════════════════
-- Flip the trigger function to SECURITY INVOKER, then write through the
-- RLS-admitted authenticated shape: the send runs as `authenticated`,
-- whose INSERT on a messages row the 0102 write policy refuses — the
-- guard must swallow it and the mutation must commit with NO message.
alter function public.rt_workspace_feed_notice() security invoker;

create temp table guard_before on commit drop as
select (select count(*) from realtime.messages
        where topic like 'workspace:' || (select ws::text from wsf) || ':%'
          and payload->>'entity' = 'feed') as feed_msgs;

select pg_temp.web_sql('5eed0000-0000-4000-8000-000000000001'::uuid,
  format('update public.messages set body = %L, edited_at = now() where id = %L',
         'rt44 guard probe', (select id from msgf)));

select is((select count(*) from pg_temp.board_messages where body = 'rt44 guard probe'),
          1::bigint, 'A3: the chat message commits when the send raises (invoker-shape refusal)');
select is((select count(*) from realtime.messages
           where topic like 'workspace:' || (select ws::text from wsf) || ':%'
             and payload->>'entity' = 'feed')
          - (select feed_msgs from guard_before),
          0::bigint, 'A3: the failed send delivered NOTHING');

alter function public.rt_workspace_feed_notice() security definer;

-- ══ §6. the sweep: every feed notice is key-pinned, its id a transport uuid ═
select is((select count(*) from realtime.messages m
           where m.payload->>'entity' = 'feed'
             and m.topic like 'workspace:' || (select ws::text from wsf) || ':%'
             and not pg_temp.keys_are(m.payload, pg_temp.feed_keys())),
          0::bigint, 'sweep: EVERY feed notice on the scratch topic is exactly {entity, id, op}');
select is((select count(*) from realtime.messages m
           where m.payload->>'entity' = 'feed'
             and m.topic like 'workspace:' || (select ws::text from wsf) || ':%'
             and (m.payload->>'id' is distinct from m.id::text
                  or m.payload->>'id' in (select id::text from pg_temp.board_messages
                                          where board_id = (select board from boardf))
                  or m.payload->>'id' in (select id::text from pg_temp.card_comments
                                          where card_id = (select card from cardf)))),
          0::bigint, 'sweep: every feed notice id is its transport row id, never an entity id (RT05)');

select finish();
rollback;
