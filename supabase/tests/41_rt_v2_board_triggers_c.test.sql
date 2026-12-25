-- 0133: rt v2 — board broadcast triggers c: comments, chat, events
-- (card #285, PR c of 3: card_comments, board_messages, events.
-- ADR-0030 payload table. Suite 39 is the template; 38/40 pin the
-- earlier migrations.)
--
-- Per table × op: exactly ONE event, on the right topic
-- (board:<id>:<version>, the 0128 coalesce-1 read), with the EXACT key
-- set of the envelope — jsonb_object_keys compared to a pinned list,
-- so a new column cannot leak silently (A2). The tombstone columns
-- (deleted_at, deleted_by, deleted_as, deleted_as_team_id) appear in
-- NO payload: the soft delete (the 0057 flip) ships op='delete' with
-- no row, and the pinned row-key list is the whole story. events'
-- detail rides whole (the events_select policy admits the full row to
-- every board reader — A2 holds) and the pinned event row-key list
-- omits workspace_id per the ADR. Rev equals board_revisions for the
-- board-topic entities (events do not bump it — the envelope carries
-- the committed value). A failed send never fails the write (A3, the
-- invoker-flip guard, now over all three new trigger functions).
-- Writes through the web server-function shape and through MCP
-- (mcp_exec) both emit. Cascade deletes do not raise; a dead board is
-- skipped, never raised at (the 0032/0130 pattern).
--
-- Multi-row ops are measured in §8: the exact number of board-topic
-- events per op is asserted and recorded in the PR body.
--
-- Counting notes: events' envelope id is the bigint identity, so every
-- id filter here is text-typed (pg_temp.msgs takes p_id text). The
-- comment/chat ops share their envelope id with nothing else (the
-- comment id and the message id are uuids minted per row; the event's
-- id is the log row's own identity), but every count still filters the
-- entity too.
--
-- Fixtures are supabase/seed.sql's: Olivia (…001) owns ws A (…00a);
-- Mia (…003) is a member; Otto (…005) is an outsider. Scratch boards,
-- cards and lists are created in-transaction (rolled back), so every
-- message count on their topics is ours alone.
begin;
create extension if not exists pgtap with schema extensions;

select plan(44);

-- Chat and comments as two lists, to keep the assertions readable.
create temp view board_messages with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is null;
create temp view card_comments with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is not null;
grant select, update, delete on board_messages, card_comments to anon, authenticated;

-- ── the probes ────────────────────────────────────────────────────────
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
create function pg_temp.ver(p_scope text, p_scope_id uuid)
returns bigint language sql as $$
  select coalesce((select version from public.realtime_topic_versions
    where scope = p_scope and scope_id = p_scope_id), 1)
$$;

create function pg_temp.topic(p_scope text, p_id uuid)
returns text language sql as $$
  select p_scope || ':' || p_id || ':' || pg_temp.ver(p_scope, p_id)
$$;

-- Messages on a topic carrying one event and (optionally) one id and
-- (optionally) one entity. The id is TEXT: events' envelope id is the
-- bigint identity, not a uuid.
create function pg_temp.msgs(p_topic text, p_event text, p_id text default null,
                             p_entity text default null)
returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic = p_topic and event = p_event
    and (p_id is null or payload->>'id' = p_id)
    and (p_entity is null or payload->>'entity' = p_entity)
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

-- The latest message's payload on a topic for one event/id/entity. NOTE:
-- realtime.messages.id is a random uuid — inserted_at is the only
-- insertion order there is.
create function pg_temp.last_payload(p_topic text, p_event text, p_id text default null,
                                     p_entity text default null)
returns jsonb language sql as $$
  select payload from realtime.messages
  where topic = p_topic and event = p_event
    and (p_id is null or payload->>'id' = p_id)
    and (p_entity is null or payload->>'entity' = p_entity)
  order by inserted_at desc limit 1
$$;

-- The board_revisions cursor.
create function pg_temp.rev(p_board uuid)
returns bigint language sql as $$
  select revision from public.board_revisions where board_id = p_board
$$;

-- The pinned key sets (ADR-0030's table, read from the live schema).
create function pg_temp.envelope_keys() returns text[] language sql as $$
  select array['entity','id','op','rev','row']
$$;
create function pg_temp.delete_keys() returns text[] language sql as $$
  select array['entity','id','op','rev']
$$;
create function pg_temp.comment_row_keys() returns text[] language sql as $$
  -- The ADR's card_comment columns; the tombstone columns
  -- (deleted_at, deleted_by, deleted_as, deleted_as_team_id) are
  -- structurally absent — this pinned list is the whole story (A2).
  select array['agent','board_id','body','card_id','client_op','connection_name',
               'created_at','edited_at','id','seq','user_id','workspace_id']
$$;
create function pg_temp.message_row_keys() returns text[] language sql as $$
  select array['agent','board_id','body','client_op','connection_name',
               'created_at','edited_at','id','seq','user_id','workspace_id']
$$;
create function pg_temp.event_row_keys() returns text[] language sql as $$
  -- The ADR's event columns. The table's workspace_id column stays off
  -- the wire: the ADR's narrower list wins.
  select array['actor_id','agent','board_id','card_id','connection_name','created_at',
               'detail','entity_id','entity_type','id','kind','tag_ids']
$$;

-- ── fixtures: a scratch board (web + mcp twins), a list, a card ───────
create temp table twins on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'RT C Web Twin'))
      -> 'data' ->> 'board_id')::uuid as web_id,
  (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'RT C MCP Twin'))
      -> 'data' ->> 'board_id')::uuid as mcp_id;

create temp table tagf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select web_id from twins), 'name', 'RT C home'))
          -> 'data' ->> 'list_id')::uuid as list_id;
create temp table cardf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
                    jsonb_build_object('list_id', (select list_id from tagf), 'title', 'RT C card'))
          -> 'data' ->> 'card_id')::uuid as id;

-- ── 1. card_comments: one event, right topic, exact key set (web) ─────
create temp table cmf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
                    jsonb_build_object('card_id', (select id from cardf),
                                       'body', 'probe comment'))
          -> 'data' ->> 'comment_id')::uuid as id;

select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert',
                       (select id::text from cmf), 'card_comment'),
          1::bigint, 'card_comments insert (web shape): exactly ONE insert event on the board topic');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'insert', (select id::text from cmf), 'card_comment'),
                           pg_temp.envelope_keys()),
          'card_comments insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'insert', (select id::text from cmf), 'card_comment')),
          pg_temp.comment_row_keys(),
          'card_comments insert: row carries exactly the pinned columns — no tombstone column rides');
select is((select payload->'row'->>'body' from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'card_comment' and payload->>'id' = (select id::text from cmf)),
          'probe comment', 'card_comments insert: the row carries the body');
select is((select (payload->>'rev')::bigint from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'id' = (select id::text from cmf) and payload->>'entity' = 'card_comment'),
          (select pg_temp.rev(web_id) from twins),
          'card_comments insert: rev equals board_revisions after the change');

select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_edit_comment',
                   jsonb_build_object('comment_id', (select id from cmf), 'body', 'probe comment v2'));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'update',
                       (select id::text from cmf), 'card_comment'),
          1::bigint, 'card_comments edit (web shape): exactly ONE update event');
select is((select payload->'row'->>'body' from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'card_comment' and payload->>'id' = (select id::text from cmf)
             and event = 'update'),
          'probe comment v2', 'card_comments edit: the row carries the new body');

select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_comment',
                   jsonb_build_object('comment_id', (select id from cmf)));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'delete',
                       (select id::text from cmf), 'card_comment'),
          1::bigint, 'card_comments soft delete (web shape): exactly ONE delete event');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'delete', (select id::text from cmf), 'card_comment'),
                           pg_temp.delete_keys()),
          'card_comments soft delete: keys are exactly {entity, id, op, rev} — no row, no tombstone column');

-- ── 2. card_comments: the MCP write shape emits too ───────────────────
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'add_comment',
                   jsonb_build_object('card_id', (select id from cardf), 'body', 'mcp comment'));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert', null, 'card_comment'),
          2::bigint, 'card_comments insert (mcp shape): the SECOND insert event — writer-agnostic');
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'edit_comment',
                   jsonb_build_object('comment_id',
                     (select id from pg_temp.card_comments where card_id = (select id from cardf)
                      and deleted_at is null order by created_at desc limit 1),
                     'body', 'mcp comment v2'));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'update', null, 'card_comment'),
          2::bigint, 'card_comments edit (mcp shape): the SECOND update event');
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_comment',
                   jsonb_build_object('comment_id',
                     (select id from pg_temp.card_comments where card_id = (select id from cardf)
                      and deleted_at is null order by created_at desc limit 1)));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'delete', null, 'card_comment'),
          2::bigint, 'card_comments soft delete (mcp shape): the SECOND delete event');

-- ── 3. board_messages: one event, right topic, exact key set (web) ────
create temp table msgf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
                    jsonb_build_object('board_id', (select web_id from twins),
                                       'body', 'probe message'))
          -> 'data' ->> 'message_id')::uuid as id;

select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert',
                       (select id::text from msgf), 'board_message'),
          1::bigint, 'board_messages insert (web shape): exactly ONE insert event on the board topic');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'insert', (select id::text from msgf), 'board_message'),
                           pg_temp.envelope_keys()),
          'board_messages insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'insert', (select id::text from msgf), 'board_message')),
          pg_temp.message_row_keys(),
          'board_messages insert: row carries exactly the pinned columns — no tombstone column rides');
select is((select (payload->>'rev')::bigint from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'id' = (select id::text from msgf) and payload->>'entity' = 'board_message'),
          (select pg_temp.rev(web_id) from twins),
          'board_messages insert: rev equals board_revisions after the change');

select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_edit_board_message',
                   jsonb_build_object('message_id', (select id from msgf), 'body', 'probe message v2'));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'update',
                       (select id::text from msgf), 'board_message'),
          1::bigint, 'board_messages edit (web shape): exactly ONE update event');
select is((select payload->'row'->>'body' from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'board_message' and payload->>'id' = (select id::text from msgf)
             and event = 'update'),
          'probe message v2', 'board_messages edit: the row carries the new body');

select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_board_message',
                   jsonb_build_object('message_id', (select id from msgf)));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'delete',
                       (select id::text from msgf), 'board_message'),
          1::bigint, 'board_messages soft delete (web shape): exactly ONE delete event');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'delete', (select id::text from msgf), 'board_message'),
                           pg_temp.delete_keys()),
          'board_messages soft delete: keys are exactly {entity, id, op, rev} — no row');

-- ── 4. board_messages: the MCP write shape emits too ──────────────────
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'post_board_message',
                   jsonb_build_object('board_id', (select web_id from twins), 'body', 'mcp message'));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert', null, 'board_message'),
          2::bigint, 'board_messages insert (mcp shape): the SECOND insert event — writer-agnostic');
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_board_message',
                   jsonb_build_object('message_id',
                     (select id from pg_temp.board_messages where board_id = (select web_id from twins)
                      and deleted_at is null order by created_at desc limit 1)));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'delete', null, 'board_message'),
          2::bigint, 'board_messages soft delete (mcp shape): the SECOND delete event');

-- ── 5. events: the log itself broadcasts, INSERT only ──────────────────
-- Cumulative deltas: every comment/chat write above already logged an
-- event row, so each assertion here is anchored to a before-count.
create temp table evt_before on commit drop as
select count(*) as n from realtime.messages
where topic = pg_temp.topic('board', (select web_id from twins))
  and payload->>'entity' = 'event' and event = 'insert';

-- The web shape: add_comment logs comment.created — its event row
-- broadcasts with the log row's bigint identity as the id.
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
                   jsonb_build_object('card_id', (select id from cardf),
                                      'body', 'event probe comment'));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert', null, 'event')
          - (select n from evt_before),
          1::bigint, 'events insert (via add_comment): exactly ONE new insert event on the board topic');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'insert', null, 'event'),
                           pg_temp.envelope_keys()),
          'events insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'insert', null, 'event')),
          pg_temp.event_row_keys(),
          'events insert: row carries exactly the pinned columns — workspace_id stays off the wire');
select is((select payload->'row'->>'kind' from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'event' and event = 'insert'
           order by inserted_at desc limit 1),
          'comment.created', 'events insert: the row carries the kind');
select is((select payload->'row'->'detail'->>'card_id' from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'event' and event = 'insert'
           order by inserted_at desc limit 1),
          (select id::text from cardf),
          'events insert: detail rides whole (the SELECT policy admits it to every board reader)');
select is((select (payload->>'rev')::bigint from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'event' and event = 'insert'
           order by inserted_at desc limit 1),
          (select pg_temp.rev(web_id) from twins),
          'events insert: rev equals board_revisions (events do not bump it)');

-- The MCP shape: post_board_message logs chat.message — its event row
-- broadcasts too.
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'post_board_message',
                   jsonb_build_object('board_id', (select web_id from twins), 'body', 'event probe message'));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert', null, 'event')
          - (select n from evt_before),
          2::bigint, 'events insert (mcp shape): the SECOND new insert event — writer-agnostic');
select is((select payload->'row'->>'kind' from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'event' and event = 'insert'
           order by inserted_at desc limit 1),
          'chat.message', 'events insert: the latest row carries the chat.message kind');

-- Writer-agnostic down to the single write helper: a direct log_event.
select public.log_event('5eed0000-0000-4000-8000-000000000001'::uuid, 'probe.kind', 'card',
                        (select id from cardf), (select web_id from twins), (select id from cardf),
                        jsonb_build_object('probe', true));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert', null, 'event')
          - (select n from evt_before),
          3::bigint, 'events insert (direct log_event): the THIRD new insert event');
select is((select payload->'row'->'detail'->>'probe' from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'event' and event = 'insert'
           order by inserted_at desc limit 1),
          'true', 'events insert: the direct write''s detail rides whole too');

-- ── 6. A3: a failed send never fails the write ────────────────────────
-- Flip every new broadcast function to SECURITY INVOKER, then write
-- through the web shape (role authenticated): the send then runs as
-- `authenticated`, whose INSERT on a data topic the 0102 write policy
-- refuses (suite 36 proved it) — the send raises at the policy, the
-- guard must swallow it, and the mutation commits with NO message. (A
-- direct SQL insert would run the invoker-flipped trigger as the
-- superuser test role, which bypasses RLS and proves nothing.)
alter function public.rt_board_broadcast_message() security invoker;
alter function public.rt_board_broadcast_event() security invoker;

create temp table guard_cm on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
                    jsonb_build_object('card_id', (select id from cardf), 'body', 'guard probe'))
          -> 'data' ->> 'comment_id')::uuid as id;

create temp table guard_before on commit drop as
select (select count(*) from realtime.messages
        where topic = pg_temp.topic('board', (select web_id from twins))
          and payload->>'entity' in ('card_comment', 'board_message', 'event')) as entity_msgs,
       (select max((payload->>'rev')::bigint) from realtime.messages
        where topic = pg_temp.topic('board', (select web_id from twins))) as max_rev;

select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_edit_comment',
                   jsonb_build_object('comment_id', (select id from guard_cm), 'body', 'guard comment'));

select is((select count(*) from pg_temp.card_comments
            where id = (select id from guard_cm) and body = 'guard comment'),
          1::bigint, 'A3: the edit commits when the send raises (invoker-shape refusal)');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' in ('card_comment', 'board_message', 'event'))
          - (select entity_msgs from guard_before),
          0::bigint, 'A3: the failed sends delivered nothing — the three new entities are silent');
-- (The whole-topic delta is NOT zero here by design: the sibling 0131
-- triggers — card_counter, revision — stayed security definer and their
-- sends succeed. The A3 claim is scoped to the flipped functions.)
select is((select count(*) from public.board_revisions
           where board_id = (select web_id from twins)
             and revision > (select max_rev from guard_before)),
          1::bigint, 'A3: board_revisions moved past the last delivered event — the poll heals');

alter function public.rt_board_broadcast_message() security definer;
alter function public.rt_board_broadcast_event() security definer;

-- ── 7. cascade deletes do not raise; the dead board is skipped ────────
-- 7a. a live-board card purge: the comment cascade is a hard delete —
-- one delete event per comment row, no raise.
create temp table purge_cm on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
                    jsonb_build_object('card_id', (select id from cardf), 'body', 'purged comment'))
          -> 'data' ->> 'comment_id')::uuid as id;
select lives_ok(
  $f$ do $$ begin
        perform set_config('orbit.purge', 'on', true);
        delete from public.cards where id = (select id from cardf);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'cascade: a live-board card purge (card_comments cascade) does not raise');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and event = 'delete' and payload->>'entity' = 'card_comment'
             and payload->>'id' = (select id::text from purge_cm)),
          1::bigint, 'cascade: the purged card''s comment emits its own delete event');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'delete', (select id::text from purge_cm), 'card_comment'),
                           pg_temp.delete_keys()),
          'cascade: the cascaded comment''s delete is exactly {entity, id, op, rev} — no row');

-- 7b. a board DELETE: comments, messages and events cascade away — the
-- dead board is skipped, the 0032/0130 pattern: no raise, no events.
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
                   jsonb_build_object('board_id', (select web_id from twins), 'body', 'doomed message'));
create temp table board_del on commit drop as
select (select count(*) from realtime.messages
        where topic = pg_temp.topic('board', (select web_id from twins))) as before;
select lives_ok(
  $f$ do $$ begin
        -- 0119's guard blocks a board hard-delete while chat messages
        -- exist; the purge paths stand it down (the 0061/0119 rule).
        perform set_config('orbit.purge', 'on', true);
        delete from public.boards where id = (select web_id from twins);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'cascade: a board DELETE (card_comments/board_messages/events cascade) does not raise');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))),
          (select "before" from board_del),
          'cascade: the dead board emits nothing (no topic row, no subscriber)');

-- ── 8. multi-row ops, measured: events-per-op on the mcp twin board ───
-- Every number here is the DELTA of board-topic messages across one op
-- on a fresh scratch board (the mcp twin), so the op's whole footprint
-- is counted, not one entity's.
create temp table meas on commit drop as
select (select mcp_id from twins) as board_id;
create temp table measf on commit drop as
select (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_list',
                    jsonb_build_object('board_id', (select board_id from meas), 'name', 'Measured home'))
          -> 'data' ->> 'list_id')::uuid as list_id;
create temp table meascard on commit drop as
select (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_card',
                    jsonb_build_object('list_id', (select list_id from measf), 'title', 'Measured card'))
          -> 'data' ->> 'card_id')::uuid as id;

-- add_comment (no mention chips): 1 card_comment insert + 1 event insert
-- + 1 card_counter insert + 1 revision update = FOUR board-topic events.
create temp table op1_before on commit drop as
select count(*) as n from realtime.messages
where topic = pg_temp.topic('board', (select board_id from meas));
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'add_comment',
                   jsonb_build_object('card_id', (select id from meascard),
                                      'body', 'measured comment'));
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select board_id from meas)))
          - (select n from op1_before),
          4::bigint,
          'measured: add_comment (no mentions) = 4 board-topic events (comment + event + counter + revision)');

-- post_board_message (no mention chips): 1 board_message insert + 1 event
-- insert + 1 revision update = THREE.
create temp table op2_before on commit drop as
select count(*) as n from realtime.messages
where topic = pg_temp.topic('board', (select board_id from meas));
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'post_board_message',
                   jsonb_build_object('board_id', (select board_id from meas), 'body', 'measured message'));
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select board_id from meas)))
          - (select n from op2_before),
          3::bigint,
          'measured: post_board_message (no mentions) = 3 board-topic events (message + event + revision)');

-- edit_comment (a plain body edit): 1 comment update + 1 revision update
-- = TWO (the 0074 counter does not move for a body edit).
create temp table op3_before on commit drop as
select count(*) as n from realtime.messages
where topic = pg_temp.topic('board', (select board_id from meas));
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'edit_comment',
                   jsonb_build_object('comment_id',
                     (select id from pg_temp.card_comments
                      where card_id = (select id from meascard)
                        and deleted_at is null order by created_at desc limit 1),
                     'body', 'measured comment v2'));
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select board_id from meas)))
          - (select n from op3_before),
          2::bigint,
          'measured: edit_comment = 2 board-topic events (comment + revision)');

-- delete_comment (the 0057 soft delete): 1 comment delete + 1 counter
-- update + 1 revision update = THREE.
create temp table op4_before on commit drop as
select count(*) as n from realtime.messages
where topic = pg_temp.topic('board', (select board_id from meas));
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_comment',
                   jsonb_build_object('comment_id',
                     (select id from pg_temp.card_comments
                      where card_id = (select id from meascard)
                        and deleted_at is null order by created_at desc limit 1)));
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select board_id from meas)))
          - (select n from op4_before),
          3::bigint,
          'measured: delete_comment = 3 board-topic events (comment delete + counter + revision)');

select finish();
rollback;
