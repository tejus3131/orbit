-- 27: offline conflicts and idempotent replay (card #257, ADR-0025
-- amending ADR-0022 point 2).
--
-- A change queued offline never silently overrides a teammate's:
-- move/update of a card may carry `expected` (the value the user saw);
-- when the row's current value differs from BOTH that and the new
-- value, the teammate's change stays and the caller is refused with
-- CONFLICT. Without `expected` the ops behave exactly as before.
--
-- Replayed creates with the same client_op answer with the row that
-- already exists (comments, board messages, lists, boards — cards
-- already have this from #144). Deleting a card (resolve) or a list
-- that is already gone SUCCEEDS and says so — but only for a caller
-- who could still have done it; everyone else keeps the identical
-- NOT_FOUND, gone or invisible alike. Rolls back.

begin;
create extension if not exists pgtap with schema extensions;

select plan(60);

-- Chat and comments as two lists, to keep the assertions readable.
create temp view board_messages with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is null;
create temp view card_comments with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is not null;
grant select, update, delete on board_messages, card_comments to anon, authenticated;

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write (PostgREST: role authenticated under the caller's
-- JWT), driven exactly like 19_card_create_idempotency.test.sql drives it.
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

-- Run one SQL statement AS a user (their JWT, role authenticated) and
-- report the outcome: 'ok' or the SQLSTATE that stopped it.
create function pg_temp.as_user(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_state text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
    v_state := 'ok';
  exception when others then
    v_state := sqlstate;
  end;
  perform set_config('role', v_role, true);
  return v_state;
end $$;

-- ── fixtures (supabase/seed.sql) ─────────────────────────────────────────
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner, board 1 owner)
-- member:   5eed0000-0000-4000-8000-000000000003 (edit on board 1)
-- viewer:   5eed0000-0000-4000-8000-000000000004 (view on board 1 and 4)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (no access to board 1)
-- ws A:     5eed0000-0000-4000-8001-00000000000a
-- board 1:  5eed0000-0000-4000-8003-000000000001 (Roadmap)
-- backlog:  5eed0000-0000-4000-8004-000000000011 (board 1, list 1)
-- todo:     5eed0000-0000-4000-8004-000000000012 (board 1, list 2)
-- inprog:   5eed0000-0000-4000-8004-000000000013 (board 1, list 3)
-- card 1:   5eed0000-0000-4000-8005-000000001001 (board 1, Backlog, open)
-- card 2:   5eed0000-0000-4000-8005-000000001002 (board 1, Backlog, open,
--           title 'Seed card 2', description '', priority 'medium')
-- list 33:  5eed0000-0000-4000-8004-000000000033 (board 3, empty)
-- list 43:  5eed0000-0000-4000-8004-000000000043 (board 4, empty)

-- ── A. move: the offline conflict guard ───────────────────────────────────

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                        'list_id', '5eed0000-0000-4000-8004-000000000012'::uuid,
                        'position', 1000,
                        'expected', jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid)))
   ->> 'ok'),
  'true',
  'a queued move lands when expected matches what the user saw');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                        'list_id', '5eed0000-0000-4000-8004-000000000012'::uuid,
                        'position', 1000,
                        'expected', jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid)))
   ->> 'ok'),
  'true',
  'a teammate who already moved it TO THE TARGET is not a conflict');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                        'list_id', '5eed0000-0000-4000-8004-000000000013'::uuid,
                        'position', 1000,
                        'expected', jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid)))
  $q$,
  'P0001', 'ORB_CONFLICT',
  'a move onto a teammate''s move is refused with CONFLICT');

select is(
  (select c.list_id from public.cards c
    where c.id = '5eed0000-0000-4000-8005-000000001001'::uuid),
  '5eed0000-0000-4000-8004-000000000012'::uuid,
  'the teammate''s placement stays after the refused move');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                        'list_id', '5eed0000-0000-4000-8004-000000000013'::uuid,
                        'position', 1000))
   ->> 'ok'),
  'true',
  'without expected the move is exactly what it always was');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                        'list_id', '5eed0000-0000-4000-8004-000000000012'::uuid,
                        'position', 1000,
                        'expected', jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000013'::uuid)))
   ->> 'ok'),
  'true',
  'expected matching the CURRENT list is never a conflict');

select is(
  (select count(*)::int from public.events e
    where e.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
      and e.kind = 'moved'),
  3,
  'the timeline logged the three real moves (same-name reorder and refused move stay out)');

-- ── B. update: the offline conflict guard ────────────────────────────────

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'title', 'Offline rename',
                        'expected', jsonb_build_object('title', 'Seed card 2')))
   ->> 'ok'),
  'true',
  'a queued rename lands when expected matches what the user saw');

select is(
  (select c.title from public.cards c
    where c.id = '5eed0000-0000-4000-8005-000000001002'::uuid),
  'Offline rename',
  'the rename landed');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'title', 'Another name',
                        'expected', jsonb_build_object('title', 'Stale title')))
  $q$,
  'P0001', 'ORB_CONFLICT',
  'a rename onto a teammate''s rename is refused with CONFLICT');

select is(
  (select c.title from public.cards c
    where c.id = '5eed0000-0000-4000-8005-000000001002'::uuid),
  'Offline rename',
  'the teammate''s title stays after the refused rename');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'title', 'Offline rename',
                        'expected', jsonb_build_object('title', 'Stale title')))
   ->> 'ok'),
  'true',
  'a teammate who already wrote the NEW value is not a conflict');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'description', 'Offline notes',
                        'expected', jsonb_build_object('description', 'old body')))
  $q$,
  'P0001', 'ORB_CONFLICT',
  'a description edit onto a teammate''s edit is refused with CONFLICT');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'description', 'Offline notes'))
   ->> 'ok'),
  'true',
  'without expected the description edit is exactly what it always was');

select is(
  (select c.description from public.cards c
    where c.id = '5eed0000-0000-4000-8005-000000001002'::uuid),
  'Offline notes',
  'the description edit landed');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'priority', 'urgent',
                        'expected', jsonb_build_object('priority', 'low')))
  $q$,
  'P0001', 'ORB_CONFLICT',
  'a priority change onto a teammate''s change is refused with CONFLICT');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'priority', 'urgent',
                        'expected', jsonb_build_object('priority', null)))
  $q$,
  'P0001', 'ORB_CONFLICT',
  'expected "no priority" against a teammate''s set priority is a conflict');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'description', 'Offline notes, extended',
                        'expected', jsonb_build_object('title', 'Stale title')))
   ->> 'ok'),
  'true',
  'different fields merge: a stale TITLE expected never blocks a description edit');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'title', 'Fresh title',
                        'priority', 'urgent',
                        'expected', jsonb_build_object('title', 'Offline rename',
                                                       'priority', 'low')))
  $q$,
  'P0001', 'ORB_CONFLICT',
  'a multi-field update with ONE conflicting field is refused whole');

select is(
  (select c.title from public.cards c
    where c.id = '5eed0000-0000-4000-8005-000000001002'::uuid),
  'Offline rename',
  'the refused multi-field update changed nothing (atomic compare-and-write)');

-- ── C. replayed comments answer with the existing row ─────────────────────

create temp table comment_replay on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
               jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                  'body', 'Queued offline',
                                  'client_op', '5eed2570-0000-4000-8000-0000000000c1'::uuid))
     -> 'data' ->> 'comment_id')::uuid as first_id,
  (pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
               jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                  'body', 'Queued offline',
                                  'client_op', '5eed2570-0000-4000-8000-0000000000c1'::uuid))
     -> 'data' ->> 'comment_id')::uuid as second_id;

select ok((select first_id from comment_replay) is not null, 'the first comment lands');
select is((select second_id from comment_replay), (select first_id from comment_replay),
          'the retried comment answers with the EXISTING row');
select is((select count(*)::int from pg_temp.card_comments
            where client_op = '5eed2570-0000-4000-8000-0000000000c1'::uuid),
          1, 'applied exactly once: one comment per client_op');
select is((select count(*)::int from public.events
            where entity_type = 'comment' and kind = 'comment.created'
              and entity_id = (select first_id from comment_replay)),
          1, 'no duplicate comment.created event on the replay');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                        'body', 'Not mine',
                        'client_op', '5eed2570-0000-4000-8000-0000000000c1'::uuid))
  $q$,
  'P0001', 'ORB_CONFLICT',
  'a foreign client_op is refused, not answered with the comment');

-- ── D. replayed board messages answer with the existing row ──────────────

create temp table message_replay on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                  'body', 'Queued offline',
                                  'client_op', '5eed2570-0000-4000-8000-0000000000d1'::uuid))
     -> 'data' ->> 'message_id')::uuid as first_id,
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                  'body', 'Queued offline',
                                  'client_op', '5eed2570-0000-4000-8000-0000000000d1'::uuid))
     -> 'data' ->> 'message_id')::uuid as second_id;

select ok((select first_id from message_replay) is not null, 'the first message lands');
select is((select second_id from message_replay), (select first_id from message_replay),
          'the retried message answers with the EXISTING row');
select is((select count(*)::int from pg_temp.board_messages
            where client_op = '5eed2570-0000-4000-8000-0000000000d1'::uuid),
          1, 'applied exactly once: one message per client_op');
select is((select count(*)::int from public.events
            where entity_type = 'message' and kind = 'chat.message'
              and entity_id = (select first_id from message_replay)),
          1, 'no duplicate chat.message event on the replay');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_post_board_message',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                        'body', 'Not mine',
                        'client_op', '5eed2570-0000-4000-8000-0000000000d1'::uuid))
  $q$,
  'P0001', 'ORB_CONFLICT',
  'a foreign client_op is refused, not answered with the message');

-- ── E. replayed lists answer with the existing row ───────────────────────

create temp table list_replay on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                  'name', 'Queued offline',
                                  'client_op', '5eed2570-0000-4000-8000-0000000000e1'::uuid))
     -> 'data' ->> 'list_id')::uuid as first_id,
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                  'name', 'Queued offline',
                                  'client_op', '5eed2570-0000-4000-8000-0000000000e1'::uuid))
     -> 'data' ->> 'list_id')::uuid as second_id;

select ok((select first_id from list_replay) is not null, 'the first list lands');
select is((select second_id from list_replay), (select first_id from list_replay),
          'the retried list answers with the EXISTING row');
select is((select count(*)::int from public.lists
            where client_op = '5eed2570-0000-4000-8000-0000000000e1'::uuid),
          1, 'applied exactly once: one list per client_op');
select is((select count(*)::int from public.events
            where entity_type = 'list' and kind = 'list.created'
              and entity_id = (select first_id from list_replay)),
          1, 'no duplicate list.created event on the replay');

select is((select count(*)::int from pg_indexes
            where schemaname = 'public' and tablename = 'lists'
              and indexname = 'lists_client_op_key'
              and indexdef like '%UNIQUE%' and indexdef like '%WHERE%'),
          1, 'the partial unique index on lists.client_op exists');

select is(pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid, $sql$
          insert into public.lists (board_id, name, position, client_op)
          values ('5eed0000-0000-4000-8003-000000000001', 'Dupe', 999,
                  '5eed2570-0000-4000-8000-0000000000e1')
        $sql$),
          '23505',
          'a duplicate client_op cannot double-apply (the unique index holds)');

-- ── F. replayed boards answer with the existing row ──────────────────────

create temp table board_replay on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'Queued offline',
                                  'client_op', '5eed2570-0000-4000-8000-0000000000f1'::uuid))
     -> 'data' ->> 'board_id')::uuid as first_id,
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'Queued offline',
                                  'client_op', '5eed2570-0000-4000-8000-0000000000f1'::uuid))
     -> 'data' ->> 'board_id')::uuid as second_id;

select ok((select first_id from board_replay) is not null, 'the first board lands');
select is((select second_id from board_replay), (select first_id from board_replay),
          'the retried board answers with the EXISTING row');
select is((select count(*)::int from public.boards
            where client_op = '5eed2570-0000-4000-8000-0000000000f1'::uuid),
          1, 'applied exactly once: one board per client_op');
select is((select count(*)::int from public.lists
            where board_id = (select first_id from board_replay)),
          3, 'the replay does not mint the default lists twice');
select is((select count(*)::int from public.events
            where entity_type = 'board' and kind = 'board.created'
              and entity_id = (select first_id from board_replay)),
          1, 'no duplicate board.created event on the replay');

select is((select count(*)::int from pg_indexes
            where schemaname = 'public' and tablename = 'boards'
              and indexname = 'boards_client_op_key'
              and indexdef like '%UNIQUE%' and indexdef like '%WHERE%'),
          1, 'the partial unique index on boards.client_op exists');

select is(pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid, $sql$
          insert into public.boards (name, workspace_id, created_by, client_op)
          values ('Dupe', '5eed0000-0000-4000-8001-00000000000a',
                  '5eed0000-0000-4000-8000-000000000001',
                  '5eed2570-0000-4000-8000-0000000000f1')
        $sql$),
          '23505',
          'a duplicate client_op cannot double-apply (the unique index holds)');

-- ── G. deleting a list that is already gone ──────────────────────────────

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000033'::uuid))
   -> 'data' ->> 'deleted'),
  'true',
  'the first delete of an empty list succeeds');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000033'::uuid))
   -> 'data' ->> 'already_gone'),
  'true',
  'the replayed delete reports already_gone');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000033'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'a caller with no access keeps NOT_FOUND for the gone list (nothing leaks)');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-0000-000000000099'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'a caller with no access gets the SAME refusal for a list that never existed');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000043'::uuid))
   -> 'data' ->> 'deleted'),
  'true',
  'the first delete of board 4''s empty list succeeds');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000043'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'a VIEWER keeps NOT_FOUND for the gone list (already-gone needs edit access)');

-- ── H. deleting a card (resolve) that is already gone ─────────────────────

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_resolve_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid))
   -> 'data' ->> 'resolved'),
  'true',
  'the first resolve succeeds');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_resolve_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid))
   -> 'data' ->> 'already_resolved'),
  'true',
  'the replayed resolve reports already_resolved');

select is(
  (select count(*)::int from public.events
    where card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
      and kind = 'resolved'),
  1,
  'no duplicate resolved event on the replay');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_resolve_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'a VIEWER keeps the identical NOT_FOUND for the already-resolved card');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_resolve_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'a caller with no access keeps the identical NOT_FOUND (nothing leaks)');

-- ── the indexes, at the row level (0071''s regression guard included) ────

select is((select count(*)::int from pg_indexes
            where schemaname = 'public' and tablename = 'messages'
              and indexname = 'messages_client_op_key'
              and indexdef like '%UNIQUE%' and indexdef like '%WHERE%'),
          1, 'the partial unique index on messages.client_op exists');

select is((select count(*)::int from pg_indexes
            where schemaname = 'public' and tablename = 'channels'
              and indexname = 'channels_card_key'
              and indexdef like '%UNIQUE%' and indexdef like '%WHERE%'),
          1, 'a card has one channel');

-- ── a viewer is still answered READ_ONLY, guarded or not ─────────────────
-- The guard locks the row; a lock matches only rows the caller may
-- update, so it must never replace the read that finds the card.

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_move_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'list_id', '5eed0000-0000-4000-8004-000000000012'::uuid, 'position', 1))
  $q$, 'P0001', 'ORB_READ_ONLY', 'viewer move without expected: READ_ONLY');
select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid, 'title', 'nope'))
  $q$, 'P0001', 'ORB_READ_ONLY', 'viewer edit without expected: READ_ONLY');
select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_move_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid,
                        'list_id', '5eed0000-0000-4000-8004-000000000012'::uuid, 'position', 1,
                        'expected', jsonb_build_object('list_id',
                          (select list_id from public.cards
                            where id = '5eed0000-0000-4000-8005-000000001002'::uuid))))
  $q$, 'P0001', 'ORB_READ_ONLY', 'viewer move with expected: READ_ONLY');
select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001002'::uuid, 'title', 'nope',
                        'expected', jsonb_build_object('title',
                          (select title from public.cards
                            where id = '5eed0000-0000-4000-8005-000000001002'::uuid))))
  $q$, 'P0001', 'ORB_READ_ONLY', 'viewer edit with expected: READ_ONLY');

select finish();
rollback;
