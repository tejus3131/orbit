-- 0130: rt v2 — board broadcast triggers and the change-log replay source
-- (card #285, PR a: lists, cards, boards. ADR-0030 payload table + D4).
--
-- Per table × op: exactly ONE event, on the right topic
-- (board:<id>:<version>, the 0128 coalesce-1 read), with the EXACT key
-- set of the envelope — jsonb_object_keys compared to a pinned list, so
-- a new column cannot leak silently (A2). The boards notice is exactly
-- {entity, id, op} — no row, no rev. A failed send never fails the
-- write (A3): the guard test flips the broadcast function to SECURITY
-- INVOKER so the send runs as `authenticated`, whose INSERT on a data
-- topic the 0102 write policy refuses (suite 36 proved it) — the send
-- raises at the policy, the guard swallows it, and the mutation commits
-- with NO message. (0129's finding stands: realtime.send swallows its
-- own internal failures, so a can't-fail-at-the-platform test would
-- prove nothing; this test forces a real raise at the policy and proves
-- the trigger cannot abort the write.) Rev equals board_revisions after
-- the change and the D4 replay view (rt_board_change_log, a projection
-- over events — no second log) has the row, RLS-scoped. Writes through
-- the web server-function shape (role authenticated under a JWT) and
-- through MCP (mcp_exec under service_role) both emit — the trigger is
-- writer-agnostic. Cascade deletes do not raise: a board DELETE skips
-- its dead topic (the 0032 pattern), a live-board list purge emits
-- per-row deletes. Multi-row ops: events per row, recorded on the card.
--
-- Fixtures are supabase/seed.sql's: Olivia (…001) owns ws A (…00a);
-- Otto (…005) is an outsider. Scratch boards are created in-transaction
-- (rolled back), so every message count on their topics is ours alone.
begin;
create extension if not exists pgtap with schema extensions;

select plan(51);

-- ── the probes ────────────────────────────────────────────────────────
create function pg_temp.act_as(p_sub uuid, p_email text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated', 'email', p_email)::text, true);
$$;

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write shape: role authenticated under the caller's JWT.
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

-- The MCP write shape: service_role -> mcp_exec.
create function pg_temp.mcp(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('role', 'service_role', true);
  begin
    select public.mcp_exec(p_user, p_op, p_arg) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- The scope's current version, with 0128's coalesce semantics.
create function pg_temp.ver(p_scope_id uuid)
returns bigint language sql as $$
  select coalesce((select version from public.realtime_topic_versions
    where scope = 'board' and scope_id = p_scope_id), 1)
$$;

create function pg_temp.topic(p_id uuid)
returns text language sql as $$
  select 'board:' || p_id || ':' || pg_temp.ver(p_id)
$$;

-- Messages on a topic carrying one event and (optionally) one id.
create function pg_temp.msgs(p_topic text, p_event text, p_id uuid default null)
returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic = p_topic and event = p_event
    and (p_id is null or payload->>'id' = p_id::text)
$$;

-- The envelope's key set, sorted — compared against a pinned list.
create function pg_temp.keys_are(p jsonb, p_want text[])
returns boolean language sql as $$
  select coalesce(array_agg(k order by k), '{}'::text[]) = p_want
  from jsonb_object_keys(p) k
$$;

create function pg_temp.row_keys(p jsonb)
returns text[] language sql as $$
  select coalesce(array_agg(k order by k), '{}'::text[])
  from jsonb_object_keys(p->'row') k
$$;

-- The latest message's payload on a topic for one event/id. NOTE:
-- realtime.messages.id is a random uuid — inserted_at is the only
-- insertion order there is.
create function pg_temp.last_payload(p_topic text, p_event text, p_id uuid default null)
returns jsonb language sql as $$
  select payload from realtime.messages
  where topic = p_topic and event = p_event
    and (p_id is null or payload->>'id' = p_id::text)
  order by inserted_at desc limit 1
$$;

-- The board_revisions cursor.
create function pg_temp.rev(p_board uuid)
returns bigint language sql as $$
  select revision from public.board_revisions where board_id = p_board
$$;

-- The D4 view read AS a caller (RLS applies to the view's invoker).
create function pg_temp.view_rows_as(p_sub uuid, p_board uuid) returns bigint
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v bigint;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  select count(*) into v from public.rt_board_change_log where board_id = p_board;
  perform set_config('role', v_role, true);
  return v;
end $$;

-- The pinned column lists (ADR-0030's table + the schema check: cards
-- gained `priority` in 0017, which the ADR's list omits — schema wins).
create function pg_temp.list_row_keys() returns text[] language sql as $$
  select array['board_id','client_op','column_id','created_at','description','id','name','position','resolves_cards']
$$;
create function pg_temp.card_row_keys() returns text[] language sql as $$
  select array['board_id','claim','client_op','created_at','created_by','description','id','links',
               'list_id','needs_you','number','position','priority','questions','resolved_at','resolved_by','status_line',
               'title','updated_at']
$$;
create function pg_temp.envelope_keys() returns text[] language sql as $$
  select array['entity','id','op','rev','row']
$$;
create function pg_temp.delete_keys() returns text[] language sql as $$
  select array['entity','id','op','rev']
$$;
create function pg_temp.notice_keys() returns text[] language sql as $$
  select array['entity','id','op']
$$;

-- ── fixtures: scratch boards, one per write shape ─────────────────────
-- Both shapes land through the same op functions; the trigger must be
-- writer-agnostic. Each board creation itself must emit exactly one
-- boards notice and three list inserts (the default lists).
create temp table twins on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'RT Web Twin'))
     -> 'data' ->> 'board_id')::uuid as web_id,
  (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'RT MCP Twin'))
     -> 'data' ->> 'board_id')::uuid as mcp_id;

-- ── 1. the boards notice: exactly {entity, id, op} ────────────────────
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic((select web_id from twins))
             and payload->>'entity' = 'board' and event = 'insert'),
          1::bigint,
          'web: board create emits exactly ONE notice on board:<id>:1');
select ok(pg_temp.keys_are(
           pg_temp.last_payload(pg_temp.topic((select web_id from twins)), 'insert',
                                (select web_id from twins)),
           pg_temp.notice_keys()),
          'notice keys are exactly {entity, id, op} — no row, no rev, no extra keys');
select is((select pg_temp.last_payload(pg_temp.topic((select web_id from twins)), 'insert',
                                       (select web_id from twins)) ? 'row'),
          false,
          'notice carries no row');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic((select mcp_id from twins))
             and payload->>'entity' = 'board' and event = 'insert'),
          1::bigint,
          'mcp: board create emits exactly ONE notice (writer-agnostic)');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic((select web_id from twins))
             and payload->>'entity' = 'list' and event = 'insert'),
          3::bigint,
          'web: the three default lists emit exactly three list inserts');

-- ── 2. lists × ops: one event, right topic, exact key set ─────────────
-- insert (web shape)
create temp table lins on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select web_id from twins),
                                       'name', 'Web list'))
          -> 'data' ->> 'list_id')::uuid as id;

select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'insert', (select id from lins)),
          1::bigint, 'lists insert: exactly ONE insert event on the board topic');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic((select web_id from twins)),
                                                'insert', (select id from lins)),
                           pg_temp.envelope_keys()),
          'lists insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic((select web_id from twins)),
                                                 'insert', (select id from lins))),
          pg_temp.list_row_keys(),
          'lists insert: row carries exactly the pinned columns (deleted_at/deleted_by never broadcast)');
select is((select (payload->>'rev')::bigint from realtime.messages
           where topic = pg_temp.topic((select web_id from twins))
             and payload->>'id' = (select id::text from lins)
           order by inserted_at desc limit 1),
          (select pg_temp.rev(web_id) from twins),
          'lists insert: rev equals board_revisions after the change');
select is((select payload->>'entity' from realtime.messages
           where payload->>'id' = (select id::text from lins) limit 1),
          'list', 'lists insert: entity is list');

-- update (web shape: rename)
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_rename_list',
                    jsonb_build_object('list_id', (select id from lins), 'name', 'Renamed'));
select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'update', (select id from lins)),
          1::bigint, 'lists update: exactly ONE update event');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic((select web_id from twins)),
                                                 'update', (select id from lins))),
          pg_temp.list_row_keys(),
          'lists update: full row, pinned columns');
select is((select payload->'row'->>'name' from realtime.messages
           where topic = pg_temp.topic((select web_id from twins))
             and payload->>'id' = (select id::text from lins)
           order by inserted_at desc limit 1),
          'Renamed', 'lists update: the row carries the new value');

-- soft delete (web shape: the 0115 mark) — op=delete, NO row
select lives_ok(
  $f$ select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
         jsonb_build_object('list_id', (select id from lins)::text)); $f$,
  'lists soft delete: the mark does not raise');
select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'delete', (select id from lins)),
          1::bigint, 'lists soft delete: exactly ONE delete event');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic((select web_id from twins)),
                                                 'delete', (select id from lins)),
                           pg_temp.delete_keys()),
          'lists soft delete: keys are exactly {entity, id, op, rev} — no row');
select is((select (payload->>'rev')::bigint from realtime.messages
           where topic = pg_temp.topic((select web_id from twins))
             and payload->>'id' = (select id::text from lins) and event = 'delete'
           order by inserted_at desc limit 1),
          (select pg_temp.rev(web_id) from twins),
          'lists soft delete: rev equals board_revisions after the change');

-- hard delete (the purge paths): the delete itself, no raise
select lives_ok(
  $f$ do $$ begin
        perform set_config('orbit.purge', 'on', true);
        delete from public.lists where id = (select id from lins);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'lists hard delete (purge): does not raise');
select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'delete', (select id from lins)),
          2::bigint, 'lists hard delete: one more delete event (mark + purge)');

-- insert (mcp shape) — the same trigger, the other writer
create temp table lins_mcp on commit drop as
select (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_list',
                    jsonb_build_object('board_id', (select web_id from twins),
                                       'name', 'MCP list'))
          -> 'data' ->> 'list_id')::uuid as id;
select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'insert', (select id from lins_mcp)),
          1::bigint,
          'lists insert through MCP (mcp_exec): exactly ONE insert event — writer-agnostic');

-- a live home list for the card tests
create temp table cardhome on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select web_id from twins),
                                       'name', 'Card home'))
          -> 'data' ->> 'list_id')::uuid as id;

-- ── 3. cards × ops: one event, right topic, exact key set ─────────────
create temp table cins on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
                    jsonb_build_object('list_id', (select id from cardhome),
                                       'title', 'Web card', 'priority', 'high'))
          -> 'data' ->> 'card_id')::uuid as id;

select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'insert', (select id from cins)),
          1::bigint, 'cards insert: exactly ONE insert event on the board topic');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic((select web_id from twins)),
                                                'insert', (select id from cins)),
                           pg_temp.envelope_keys()),
          'cards insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic((select web_id from twins)),
                                                 'insert', (select id from cins))),
          pg_temp.card_row_keys(),
          'cards insert: row carries exactly the pinned columns (including 0017 priority — the ADR-vs-schema discrepancy, schema wins)');
select is((select (payload->'row'->>'number')::int from realtime.messages
           where topic = pg_temp.topic((select web_id from twins))
             and payload->>'id' = (select id::text from cins) and event = 'insert'),
          (select number from public.cards where id = (select id from cins)),
          'cards insert: the BEFORE trigger''s number is in the broadcast row');
select is((select (payload->>'rev')::bigint from realtime.messages
           where topic = pg_temp.topic((select web_id from twins))
             and payload->>'id' = (select id::text from cins) and event = 'insert'
           order by inserted_at desc limit 1),
          (select pg_temp.rev(web_id) from twins),
          'cards insert: rev equals board_revisions after the change');

-- update (web shape)
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
                    jsonb_build_object('card_id', (select id from cins), 'title', 'Renamed card'));
select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'update', (select id from cins)),
          1::bigint, 'cards update: exactly ONE update event');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic((select web_id from twins)),
                                                 'update', (select id from cins))),
          pg_temp.card_row_keys(), 'cards update: full row, pinned columns');

-- hard delete (purge): the last-known id, no row
select lives_ok(
  $f$ do $$ begin
        perform set_config('orbit.purge', 'on', true);
        delete from public.cards where id = (select id from cins);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'cards hard delete (purge): does not raise');
select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'delete', (select id from cins)),
          1::bigint, 'cards hard delete: exactly ONE delete event carrying the last-known id');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic((select web_id from twins)),
                                                 'delete', (select id from cins)),
                           pg_temp.delete_keys()),
          'cards hard delete: keys are exactly {entity, id, op, rev} — no row');

-- insert (mcp shape)
create temp table cins_mcp on commit drop as
select (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_card',
                    jsonb_build_object('list_id', (select id from cardhome),
                                       'title', 'MCP card'))
          -> 'data' ->> 'card_id')::uuid as id;
select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'insert', (select id from cins_mcp)),
          1::bigint,
          'cards insert through MCP (mcp_exec): exactly ONE insert event — writer-agnostic');

-- ── 4. A3: a failed send never fails the write ─────────────────────────
-- Flip the broadcast function to SECURITY INVOKER: the send then runs
-- as `authenticated`, whose INSERT on a data topic the 0102 write
-- policy refuses (suite 36) — realtime.send raises at the policy, the
-- trigger's exception guard must swallow it, and the mutation must
-- commit with no message.
alter function public.rt_board_broadcast_row() security invoker;
alter function public.rt_board_notice() security invoker;

create temp table guard on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select web_id from twins),
                                       'name', 'Guard list'))
          -> 'data' ->> 'list_id')::uuid as id;

select is((select count(*) from public.lists where id = (select id from guard)),
          1::bigint, 'A3: the write commits when the send raises (invoker-shape refusal)');
-- 0131: board_revisions now broadcasts itself (the ADR's `revision`
-- entity), so the bump's own revision event delivers the committed rev
-- even while the row broadcast's send is refused — the poll-heal
-- signal is the revision event, not a revision left undelivered.
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic((select web_id from twins))
             and payload->>'entity' = 'revision'
             and (payload->>'rev')::bigint = (select revision from public.board_revisions
                                              where board_id = (select web_id from twins))),
          1::bigint,
          'A3: the bump''s revision event delivered the committed rev — the poll heals through it (0131)');
select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'insert', (select id from guard)),
          0::bigint, 'A3: the failed send delivered nothing');

alter function public.rt_board_broadcast_row() security definer;
alter function public.rt_board_notice() security definer;

-- ── 5. D4: the change log is a view over events, RLS-scoped ───────────
select has_view('public', 'rt_board_change_log',
  'D4: the replay source exists as a view over events (no second log)');
select is((select count(*) from public.rt_board_change_log
           where board_id = (select web_id from twins)
             and entity = 'list' and id = (select id from lins) and op = 'insert'),
          1::bigint, 'D4: the list insert has its change-log row');
select is((select count(*) from public.rt_board_change_log
           where board_id = (select web_id from twins)
             and entity = 'list' and id = (select id from lins) and op = 'delete'),
          1::bigint, 'D4: the list soft delete has its change-log row (op=delete)');
select is((select count(*) from public.rt_board_change_log
           where board_id = (select web_id from twins)
             and entity = 'card' and id = (select id from cins_mcp) and op = 'insert'),
          1::bigint, 'D4: the card create (''created'' kind) maps to op=insert');
select is((select count(*) from public.rt_board_change_log
           where board_id = (select web_id from twins)
             and entity = 'board' and id = (select web_id from twins) and op = 'insert'),
          1::bigint, 'D4: the board create has its change-log row');
select columns_are('public', 'rt_board_change_log',
                   array['board_id','change_id','entity','id','op','kind','created_at'],
                   'D4: the view projects exactly the replay columns');
select is(pg_temp.view_rows_as('5eed0000-0000-4000-8000-000000000005'::uuid,
                               (select web_id from twins)),
          0::bigint,
          'D4/RLS: an outsider reads zero change-log rows (security_invoker + events RLS)');
select is(pg_temp.view_rows_as('5eed0000-0000-4000-8000-000000000001'::uuid,
                               (select web_id from twins)) > 0,
          true,
          'D4/RLS: a member reads the change-log rows (RLS-scoped, not empty-by-broken)');

-- ── 6. cascades do not raise ───────────────────────────────────────────
-- A board DELETE cascades lists/cards: the dead board is skipped (the
-- 0032 pattern) — no raise, no events on a topic nobody can serve.
create temp table cascade_board on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', 'Cascade board'))
          -> 'data' ->> 'board_id')::uuid as id;
create temp table cascade_counts on commit drop as
select (select count(*) from realtime.messages
        where topic = pg_temp.topic((select id from cascade_board))) as before;

select lives_ok(
  $f$ delete from public.boards where id = (select id from cascade_board); $f$,
  'cascade: a board DELETE (lists/cards cascade) does not raise');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic((select id from cascade_board))),
          (select "before" from cascade_counts),
          'cascade: the dead board emits nothing (no version row, no subscriber)');

-- A live-board list purge with cards: per-row deletes, no raise.
create temp table purge_list on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select web_id from twins),
                                       'name', 'Purge list'))
          -> 'data' ->> 'list_id')::uuid as id;
insert into public.cards (board_id, list_id, title, position, created_by)
select (select web_id from twins), (select id from purge_list), 'Purge card ' || g, g::double precision,
       '5eed0000-0000-4000-8000-000000000001'::uuid
from generate_series(1, 3) g;
create temp table purged_cards on commit drop as
select id from public.cards where list_id = (select id from purge_list);
select is((select count(*) from purged_cards), 3::bigint,
          'cascade: the three purge-fixture cards exist');

select lives_ok(
  $f$ do $$ begin
        perform set_config('orbit.purge', 'on', true);
        delete from public.lists where id = (select id from purge_list);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'cascade: a live-board list purge with cards does not raise');
select is(pg_temp.msgs(pg_temp.topic((select web_id from twins)), 'delete', (select id from purge_list)),
          1::bigint, 'cascade: the purged list emits its own delete event');
select is((select count(*) from realtime.messages m
           where m.topic = pg_temp.topic((select web_id from twins))
             and m.event = 'delete' and m.payload->>'entity' = 'card'
             and (m.payload->>'id')::uuid in (select id from purged_cards)),
          3::bigint,
          'cascade: per-row card deletes — one delete event per cascaded card (3)');

-- ── 7. multi-row ops: events per row, no raise ─────────────────────────
create temp table multi on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select web_id from twins),
                                       'name', 'Multi list'))
          -> 'data' ->> 'list_id')::uuid as id;
insert into public.cards (board_id, list_id, title, position, created_by)
select (select web_id from twins), (select id from multi), 'Multi card ' || g, g::double precision,
       '5eed0000-0000-4000-8000-000000000001'::uuid
from generate_series(1, 3) g;
create temp table multi_ids on commit drop as
select id from public.cards where list_id = (select id from multi);

-- one statement, three rows → three events (recorded on the card)
update public.cards set position = position + 1000
where list_id = (select id from multi);
select is((select count(*) from realtime.messages m
           where m.topic = pg_temp.topic((select web_id from twins))
             and m.event = 'update' and m.payload->>'entity' = 'card'
             and (m.payload->>'id')::uuid in (select id from multi_ids)),
          3::bigint,
          'multi-row update (3 cards, one statement): one update event per row — 3 events per op, recorded on the card');
select is((select max((m.payload->>'rev')::bigint) from realtime.messages m
           where m.topic = pg_temp.topic((select web_id from twins))
             and m.event = 'update' and m.payload->>'entity' = 'card'
             and (m.payload->>'id')::uuid in (select id from multi_ids)),
          (select pg_temp.rev(web_id) from twins),
          'multi-row: the batch''s last event''s rev equals the committed board_revisions');

-- a card move across lists: ONE update event (single-row op)
create temp table multi2 on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select web_id from twins),
                                       'name', 'Multi target'))
          -> 'data' ->> 'list_id')::uuid as id,
  (select id from public.cards where list_id = (select id from multi) limit 1) as card_id;
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
                    jsonb_build_object('card_id', (select card_id from multi2),
                                       'list_id', (select id from multi2)));
select is((select count(*) from realtime.messages m
           where m.topic = pg_temp.topic((select web_id from twins))
             and m.event = 'update'
             and m.payload->>'id' = (select card_id::text from multi2)
             and m.payload->'row'->>'list_id' = (select id::text from multi2)),
          1::bigint,
          'card move across lists: exactly ONE update event per moved card');

select finish();
rollback;
