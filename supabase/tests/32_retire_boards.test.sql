-- 32: retiring boards (card #268, migration 0119).
--
-- A retired board is read-only and off the live surfaces, and NOTHING is
-- deleted: the mark (retired_at/retired_by) is written by one definer
-- helper that restates every rule (the delete-tier right, the
-- no-open-cards precondition, the idempotent already-answers), web and
-- MCP reach it through the same op (ADR-5), and per-table triggers make
-- read-only true for EVERY writer on cards, lists, board chat,
-- comments, tags and assignees. Hard delete is a database rule with no
-- user surface: a board that ever had a card or a chat message never
-- deletes (the workspace guard counts both now), and the purge paths
-- that stand the guards down are kept for the service layer only.
-- Account deletion hands a retired board over without losing the mark.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(58);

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

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write (PostgREST: role authenticated under the caller's
-- JWT), driven exactly like 17_board_write_path.test.sql drives it.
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

-- The MCP write, the way the edge function makes it: service_role ->
-- mcp_exec, which impersonates the PAT user before dispatch.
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

-- Capture a raise the way 11_error_catalogue.test.sql does.
create function pg_temp.orb(p_query text) returns jsonb
language plpgsql as $$
declare
  v_message  text;
  v_detail   text;
  v_sqlstate text;
begin
  execute p_query;
  return jsonb_build_object('ok', true);
exception when others then
  get stacked diagnostics
    v_message  = MESSAGE_TEXT,
    v_detail   = PG_EXCEPTION_DETAIL,
    v_sqlstate = RETURNED_SQLSTATE;
  return jsonb_build_object(
    'ok', false,
    'sqlstate', v_sqlstate,
    'message', v_message,
    'detail', coalesce(v_detail, '{}')::jsonb);
end $$;

-- ── fixtures (supabase/seed.sql + board fixtures below) ────────────────
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner)
-- admin:    5eed0000-0000-4000-8000-000000000002 (ws A admin)
-- mia:      5eed0000-0000-4000-8000-000000000003 (ws A member)
-- vic:      5eed0000-0000-4000-8000-000000000004 (ws A member, view on c5)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (no ws A membership)
-- ws A:     5eed0000-0000-4000-8001-00000000000a
--
-- Board fixtures (direct inserts, the 26_workspace_owns_boards pattern:
-- the test role bypasses RLS; the guards are what is under test):
--   c1 Finished    owner's, one resolved card + one message — the keep-it-all case
--   c2 Still going owner's, one open card — the precondition case
--   c3 Blank       owner's, never had work — the hard-delete case
--   c4 Quiet work  owner's, one message, no cards — messages count too
--   c5 Member-made mia's (plain member), one resolved card — the creator right
--   d1/d2          boards of the workspace-delete guard's two fixture workspaces

insert into public.boards (id, workspace_id, name, created_by, description) values
  ('5eed0000-0000-4000-8003-0000000000c1'::uuid, '5eed0000-0000-4000-8001-00000000000a'::uuid, 'Finished',    '5eed0000-0000-4000-8000-000000000001'::uuid, 'One resolved card and one message'),
  ('5eed0000-0000-4000-8003-0000000000c2'::uuid, '5eed0000-0000-4000-8001-00000000000a'::uuid, 'Still going', '5eed0000-0000-4000-8000-000000000001'::uuid, 'One open card'),
  ('5eed0000-0000-4000-8003-0000000000c3'::uuid, '5eed0000-0000-4000-8001-00000000000a'::uuid, 'Blank',       '5eed0000-0000-4000-8000-000000000001'::uuid, 'Never had work'),
  ('5eed0000-0000-4000-8003-0000000000c4'::uuid, '5eed0000-0000-4000-8001-00000000000a'::uuid, 'Quiet work',  '5eed0000-0000-4000-8000-000000000001'::uuid, 'One message, no cards'),
  ('5eed0000-0000-4000-8003-0000000000c5'::uuid, '5eed0000-0000-4000-8001-00000000000a'::uuid, 'Member-made', '5eed0000-0000-4000-8000-000000000003'::uuid, 'Created by a plain member');

-- Vic can SEE the member-made board (view) so the right-refusal leg
-- below exercises the retire right, not the visibility policy.
insert into public.board_access (board_id, team_id, access)
values ('5eed0000-0000-4000-8003-0000000000c5'::uuid, public.person_of((select workspace_id from public.boards where id = '5eed0000-0000-4000-8003-0000000000c5'::uuid), '5eed0000-0000-4000-8000-000000000004'::uuid), 'view');

insert into public.lists (id, board_id, name, position) values
  ('5eed0000-0000-4000-800b-0000000000c1'::uuid, '5eed0000-0000-4000-8003-0000000000c1'::uuid, 'Done',   public.allocate_list_position('5eed0000-0000-4000-8003-0000000000c1'::uuid)),
  ('5eed0000-0000-4000-800b-0000000000c2'::uuid, '5eed0000-0000-4000-8003-0000000000c2'::uuid, 'To do',  public.allocate_list_position('5eed0000-0000-4000-8003-0000000000c2'::uuid)),
  ('5eed0000-0000-4000-800b-0000000000c5'::uuid, '5eed0000-0000-4000-8003-0000000000c5'::uuid, 'Done',   public.allocate_list_position('5eed0000-0000-4000-8003-0000000000c5'::uuid));

insert into public.cards (id, board_id, list_id, title, description, position, priority, created_by, resolved_at, resolved_by) values
  ('5eed0000-0000-4000-800c-0000000000c1'::uuid, '5eed0000-0000-4000-8003-0000000000c1'::uuid, '5eed0000-0000-4000-800b-0000000000c1'::uuid, 'Shipped it', '', public.allocate_card_position('5eed0000-0000-4000-800b-0000000000c1'::uuid), 'low', '5eed0000-0000-4000-8000-000000000001'::uuid, now(), '5eed0000-0000-4000-8000-000000000001'::uuid),
  ('5eed0000-0000-4000-800c-0000000000c2'::uuid, '5eed0000-0000-4000-8003-0000000000c2'::uuid, '5eed0000-0000-4000-800b-0000000000c2'::uuid, 'Still open', '', public.allocate_card_position('5eed0000-0000-4000-800b-0000000000c2'::uuid), 'medium', '5eed0000-0000-4000-8000-000000000001'::uuid, null, null),
  ('5eed0000-0000-4000-800c-0000000000c5'::uuid, '5eed0000-0000-4000-8003-0000000000c5'::uuid, '5eed0000-0000-4000-800b-0000000000c5'::uuid, 'Done here too', '', public.allocate_card_position('5eed0000-0000-4000-800b-0000000000c5'::uuid), 'low', '5eed0000-0000-4000-8000-000000000003'::uuid, now(), '5eed0000-0000-4000-8000-000000000003'::uuid);

select pg_temp.say('board', '5eed0000-0000-4000-8003-0000000000c1', '5eed0000-0000-4000-8000-000000000001', 'the wrap-up thread'),
       pg_temp.say('board', '5eed0000-0000-4000-8003-0000000000c4', '5eed0000-0000-4000-8000-000000000001', 'the only work here is chat');

insert into public.tags (id, workspace_id, name, description) values
  ('5eed0000-0000-4000-800e-0000000000c1'::uuid, '5eed0000-0000-4000-8001-00000000000a'::uuid, 'fixture-attached', 'Delete-leg fixture tag'),
  ('5eed0000-0000-4000-800e-0000000000c2'::uuid, '5eed0000-0000-4000-8001-00000000000a'::uuid, 'fixture-free', 'Insert-leg fixture tag');

insert into public.card_tags (card_id, tag_id) values
  ('5eed0000-0000-4000-800c-0000000000c5'::uuid, '5eed0000-0000-4000-800e-0000000000c1'::uuid);

insert into public.card_assignees (card_id, team_id) values
  ('5eed0000-0000-4000-800c-0000000000c5'::uuid, public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003'));

-- The card's timeline row — the "history is kept" stake of section C.
select public.log_event('5eed0000-0000-4000-8000-000000000001'::uuid, 'created', 'card',
                        '5eed0000-0000-4000-800c-0000000000c1'::uuid,
                        '5eed0000-0000-4000-8003-0000000000c1'::uuid,
                        '5eed0000-0000-4000-800c-0000000000c1'::uuid,
                        jsonb_build_object('title', 'Shipped it'));

-- The workspace-delete guard's two fixtures: one holds ONLY chat, one
-- holds ONLY a card — the two halves of the #268 rule.
insert into public.workspaces (id, name, slug) values
  ('5eed0000-0000-4000-8001-0000000000e1'::uuid, 'Quiet space', 'retire-test-quiet'),
  ('5eed0000-0000-4000-8001-0000000000e2'::uuid, 'Card space', 'retire-test-cards');
select public.join_workspace('5eed0000-0000-4000-8001-0000000000e1'::uuid, '5eed0000-0000-4000-8000-000000000001'::uuid, 'owner'),
       public.join_workspace('5eed0000-0000-4000-8001-0000000000e2'::uuid, '5eed0000-0000-4000-8000-000000000001'::uuid, 'owner');
insert into public.boards (id, workspace_id, name, created_by, description) values
  ('5eed0000-0000-4000-8003-0000000000d1'::uuid, '5eed0000-0000-4000-8001-0000000000e1'::uuid, 'Quiet board', '5eed0000-0000-4000-8000-000000000001'::uuid, 'One message, no cards'),
  ('5eed0000-0000-4000-8003-0000000000d2'::uuid, '5eed0000-0000-4000-8001-0000000000e2'::uuid, 'Card board',  '5eed0000-0000-4000-8000-000000000001'::uuid, 'One card, no messages');
select pg_temp.say('board', '5eed0000-0000-4000-8003-0000000000d1', '5eed0000-0000-4000-8000-000000000001', 'the only work');
insert into public.lists (id, board_id, name, position) values
  ('5eed0000-0000-4000-800b-0000000000d2'::uuid, '5eed0000-0000-4000-8003-0000000000d2'::uuid, 'To do', public.allocate_list_position('5eed0000-0000-4000-8003-0000000000d2'::uuid));
insert into public.cards (id, board_id, list_id, title, description, position, priority, created_by) values
  ('5eed0000-0000-4000-800c-0000000000d2'::uuid, '5eed0000-0000-4000-8003-0000000000d2'::uuid, '5eed0000-0000-4000-800b-0000000000d2'::uuid, 'The work', '', public.allocate_card_position('5eed0000-0000-4000-800b-0000000000d2'::uuid), 'low', '5eed0000-0000-4000-8000-000000000001'::uuid);

-- ── A. retire: the rule, the right, the precondition — one op for web and MCP ──

create temp table c_before on commit drop as
select
  (select count(*)::int from public.cards where board_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid) as cards,
  (select count(*)::int from public.lists where board_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid) as lists,
  (select count(*)::int from pg_temp.board_messages where board_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid) as messages,
  (select count(*)::int from public.events e
    where e.card_id in (select id from public.cards
                        where board_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid)) as events,
  (select resolved_at from public.cards where id = '5eed0000-0000-4000-800c-0000000000c1'::uuid) as resolved;

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c1'::uuid))
   -> 'data' ->> 'retired'),
  'true',
  'web: the owner retires a board whose cards are all resolved');

select is(
  (select (retired_at is not null and retired_by = public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000001'))
     from public.boards b where b.id = '5eed0000-0000-4000-8003-0000000000c1'::uuid),
  true,
  'the row carries the mark: retired_at set, retired_by the actor');

select is(
  (select exists (
     select 1 from public.events e
     where e.entity_type = 'board' and e.kind = 'board.retired'
       and e.entity_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid
       and e.board_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid)),
  true,
  'the board.retired event is logged');

select is(
  (select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c1'::uuid))
   -> 'data' ->> 'retired'),
  'false',
  'mcp: retiring an already-retired board answers false (the replay shape)');

select is(
  (select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c1'::uuid))
   -> 'data' ->> 'already_retired'),
  'true',
  'mcp: ...and already_retired says why (idempotent, no second event)');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c2'::uuid))
  $q$,
  'P0001', 'ORB_PRECONDITION',
  'web: open cards refuse the retire');

select is(
  (select pg_temp.orb($q$
    select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_board',
       jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c2'::uuid))
    $q$) -> 'detail' ->> 'message'),
  'this board still has open cards — resolve them first',
  'the refusal says what to do (the catalogue text)');

select throws_ok($q$
  select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c2'::uuid))
  $q$,
  'P0001', 'ORB_PRECONDITION',
  'mcp: the same refusal through mcp_exec (one rule, ADR-5)');

select is(
  (select retired_at is null from public.boards b
    where b.id = '5eed0000-0000-4000-8003-0000000000c2'::uuid),
  true,
  'the refused retire changed nothing');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c5'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'a plain member who can see the board still cannot retire it (the right is the delete tier)');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c5'::uuid))
   -> 'data' ->> 'retired'),
  'true',
  'the member creator retires their own board (0112 creator clause + membership)');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000002'::uuid, 'mcp_delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c4'::uuid))
   -> 'data' ->> 'retired'),
  'true',
  'a workspace admin retires (the owner/admin tier)');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c4'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'a non-member is refused');

-- ── B. revive: the same right, the already-answers, the cycle ──────────

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_revive_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c5'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'a plain member cannot revive either (the revive right is the retire right)');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000002'::uuid, 'mcp_revive_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c5'::uuid))
   -> 'data' ->> 'revived'),
  'true',
  'a workspace admin revives');

select is(
  (select (retired_at is null and retired_by is null)
     from public.boards b where b.id = '5eed0000-0000-4000-8003-0000000000c5'::uuid),
  true,
  'the mark is gone (retired_at and retired_by both null)');

select is(
  (select exists (
     select 1 from public.events e
     where e.entity_type = 'board' and e.kind = 'board.revived'
       and e.entity_id = '5eed0000-0000-4000-8003-0000000000c5'::uuid)),
  true,
  'the board.revived event is logged');

select is(
  (select pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'revive_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c5'::uuid))
   -> 'data' ->> 'revived'),
  'false',
  'mcp: reviving a live board answers false');

select is(
  (select pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'revive_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c5'::uuid))
   -> 'data' ->> 'already_live'),
  'true',
  'mcp: ...and already_live says why');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_delete_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c5'::uuid))
   -> 'data' ->> 'retired'),
  'true',
  'the creator retires it again (the retire → revive → retire cycle)');

-- ── C. nothing is lost after a revive ─────────────────────────────────

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_revive_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c1'::uuid))
   -> 'data' ->> 'revived'),
  'true',
  'the owner revives the finished board');

select is(
  (select count(*)::int from public.cards
    where board_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid),
  (select cards from c_before),
  'every card is still there');

select is(
  (select resolved_at = (select resolved from c_before)
     from public.cards where id = '5eed0000-0000-4000-800c-0000000000c1'::uuid),
  true,
  'the card is still resolved, with its own resolution time');

select is(
  (select count(*)::int from public.lists
    where board_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid),
  (select lists from c_before),
  'every list is still there');

select is(
  (select count(*)::int from pg_temp.board_messages
    where board_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid),
  (select messages from c_before),
  'the chat is still there');

select is(
  (select count(*)::int from public.events e
    where e.card_id in (select id from public.cards
                        where board_id = '5eed0000-0000-4000-8003-0000000000c1'::uuid)),
  (select events from c_before),
  'every card timeline event survived');

select is(
  (select pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid, $q$
     insert into public.cards (board_id, list_id, title, description, position, priority, created_by)
     values ('5eed0000-0000-4000-8003-0000000000c1'::uuid, '5eed0000-0000-4000-800b-0000000000c1'::uuid,
             'Post-revive card', '', 1, 'low', '5eed0000-0000-4000-8000-000000000001'::uuid)
   $q$)),
  'ok',
  'the revived board is writable again (the freeze lifted)');

-- ── D. read-only for EVERY writer while retired ────────────────────────
-- c5 is retired again (B), and its guard raises for direct SQL and for
-- the MCP writer alike — the ops do not restate retirement; the guards
-- are the invariant layer (the 0115 precedent).

select throws_ok(
  $$insert into public.cards (board_id, list_id, title, description, position, priority, created_by)
    values ('5eed0000-0000-4000-8003-0000000000c5'::uuid, '5eed0000-0000-4000-800b-0000000000c5'::uuid,
            'Nope', '', 1, 'low', '5eed0000-0000-4000-8000-000000000001'::uuid)$$,
  'P0001', 'this board is retired — revive it first',
  'cards: insert refuses');

select throws_ok(
  $$update public.cards set title = 'Nope'
    where id = '5eed0000-0000-4000-800c-0000000000c5'::uuid$$,
  'P0001', 'this board is retired — revive it first',
  'cards: update refuses');

select throws_ok(
  $$insert into public.lists (board_id, name, position)
    values ('5eed0000-0000-4000-8003-0000000000c5'::uuid, 'Nope', 1)$$,
  'P0001', 'this board is retired — revive it first',
  'lists: insert refuses');

select throws_ok(
  $$update public.lists set name = 'Nope'
    where id = '5eed0000-0000-4000-800b-0000000000c5'::uuid$$,
  'P0001', 'this board is retired — revive it first',
  'lists: update refuses (a rename, and 0115 delete is an update)');

select throws_ok(
  $$select pg_temp.say('board', '5eed0000-0000-4000-8003-0000000000c5',
                       '5eed0000-0000-4000-8000-000000000001', 'Nope')$$,
  'P0001', 'this board is retired — revive it first',
  'board_messages: insert refuses');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c5'::uuid, 'body', 'Nope'))
  $q$,
  'P0001', 'this board is retired — revive it first',
  'the MCP writer hits the same wall (the op does not restate retirement)');

select throws_ok(
  $$select pg_temp.say('card', '5eed0000-0000-4000-800c-0000000000c5',
                       '5eed0000-0000-4000-8000-000000000001', 'Nope')$$,
  'P0001', 'this board is retired — revive it first',
  'card_comments: insert refuses');

select throws_ok(
  $$insert into public.card_tags (card_id, tag_id)
    values ('5eed0000-0000-4000-800c-0000000000c5'::uuid, '5eed0000-0000-4000-800e-0000000000c2'::uuid)$$,
  'P0001', 'this board is retired — revive it first',
  'card_tags: insert refuses');

select throws_ok(
  $$delete from public.card_tags
    where card_id = '5eed0000-0000-4000-800c-0000000000c5'::uuid
      and tag_id = '5eed0000-0000-4000-800e-0000000000c1'::uuid$$,
  'P0001', 'this board is retired — revive it first',
  'card_tags: delete refuses');

select throws_ok(
  $$insert into public.card_assignees (card_id, team_id)
    values ('5eed0000-0000-4000-800c-0000000000c5'::uuid, public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000001'))$$,
  'P0001', 'this board is retired — revive it first',
  'card_assignees: insert refuses');

select throws_ok(
  $$delete from public.card_assignees
    where card_id = '5eed0000-0000-4000-800c-0000000000c5'::uuid
      and team_id = public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003')$$,
  'P0001', 'this board is retired — revive it first',
  'card_assignees: delete refuses');

select throws_ok(
  $$update public.boards set name = 'Nope'
    where id = '5eed0000-0000-4000-8003-0000000000c5'::uuid$$,
  'P0001', 'this board is retired — revive it first',
  'boards: the retired row itself is frozen (rename)');

-- ── E. the mark is the helper's alone ─────────────────────────────────

select throws_ok(
  $$update public.boards set retired_at = now()
    where id = '5eed0000-0000-4000-8003-0000000000c2'::uuid$$,
  'P0001', 'board retirement can only change through the retire and revive actions',
  'a direct retire write on a live board is refused (it would bypass the precondition)');

select throws_ok(
  $$update public.boards set retired_at = null
    where id = '5eed0000-0000-4000-8003-0000000000c5'::uuid$$,
  'P0001', 'board retirement can only change through the retire and revive actions',
  'a direct revive write is refused (it would bypass the right)');

select throws_ok(
  $$update public.boards set retired_by = null, name = 'Nope'
    where id = '5eed0000-0000-4000-8003-0000000000c4'::uuid$$,
  'P0001', 'board retirement can only change through the retire and revive actions',
  'the FK set-null shape plus one other column still raises (whole-row compare)');

select lives_ok(
  $$update public.boards set retired_by = null
    where id = '5eed0000-0000-4000-8003-0000000000c4'::uuid$$,
  'the FK set-null shape alone rides through (0011 audit treatment)');

select is(
  (select retired_at is not null
     from public.boards b where b.id = '5eed0000-0000-4000-8003-0000000000c4'::uuid),
  true,
  'the set-null kept the retirement; only the retirer was forgotten');

select throws_ok(
  $$insert into public.boards (id, workspace_id, name, created_by, description, retired_at)
    values ('5eed0000-0000-4000-8003-0000000000c6'::uuid,
            '5eed0000-0000-4000-8001-00000000000a'::uuid, 'Born retired',
            '5eed0000-0000-4000-8000-000000000001'::uuid, '', now())$$,
  'P0001', 'a new board cannot be created retired — retire it through the retire action',
  'a board is never born retired');

-- ── F. hard delete is a database rule with no user surface ────────────

select throws_ok(
  $$delete from public.boards where id = '5eed0000-0000-4000-8003-0000000000c2'::uuid$$,
  'P0001', 'this board holds cards and cannot be hard-deleted — retire it instead (nothing is lost; it can be revived)',
  'a board with a card never hard-deletes');

select throws_ok(
  $$delete from public.boards where id = '5eed0000-0000-4000-8003-0000000000c4'::uuid$$,
  'P0001', 'this board holds chat messages and cannot be hard-deleted — retire it instead (nothing is lost; it can be revived)',
  'a board with chat never hard-deletes (messages count now, #268)');

select lives_ok(
  $$delete from public.boards where id = '5eed0000-0000-4000-8003-0000000000c3'::uuid$$,
  'a never-had-work board hard-deletes (direct SQL; no user surface reaches this)');

select set_config('orbit.purge', 'on', true);
select lives_ok(
  $$delete from public.boards where id = '5eed0000-0000-4000-8003-0000000000c4'::uuid$$,
  'the purge standdown still rides (the retained service path; old builds keep purging through the new guard)');
select set_config('orbit.purge', '', true);

-- ── G. the workspace delete guard counts messages now ──────────────────

select throws_ok(
  $$delete from public.workspaces where id = '5eed0000-0000-4000-8001-0000000000e1'::uuid$$,
  'P0001', 'boards in this workspace still hold 1 chat message — work cannot be deleted; the workspace keeps its boards',
  'a workspace whose only work is chat refuses to delete (#268)');

select is(
  (select exists (select 1 from public.workspaces
    where id = '5eed0000-0000-4000-8001-0000000000e1'::uuid)),
  true,
  'the refused delete changed nothing');

select throws_ok(
  $$delete from public.workspaces where id = '5eed0000-0000-4000-8001-0000000000e2'::uuid$$,
  'P0001', 'boards in this workspace still hold 1 card — work cannot be deleted; the workspace keeps its boards (retire the finished ones)',
  'the card rule carries the reworded text');

select is(
  (select exists (select 1 from public.workspaces
    where id = '5eed0000-0000-4000-8001-0000000000e2'::uuid)),
  true,
  'still there');

-- ── H. account deletion hands a retired board over, mark intact ───────

select lives_ok(
  $$delete from public.accounts where id = '5eed0000-0000-4000-8000-000000000003'::uuid$$,
  'the account deletion completes (the guards let the cascade through)');

select is(
  (select (created_by is not null and public.account_of(created_by) is null)
     from public.boards b
    where b.id = '5eed0000-0000-4000-8003-0000000000c5'::uuid),
  true,
  'the board stays by its creator''s person team, which has no account left');

select is(
  (select (retired_at is not null and public.account_of(retired_by) is null
           and retired_by is not null)
     from public.boards b where b.id = '5eed0000-0000-4000-8003-0000000000c5'::uuid),
  true,
  'the retirement kept; retired_by still names the person team');

select throws_ok(
  $$insert into public.lists (board_id, name, position)
    values ('5eed0000-0000-4000-8003-0000000000c5'::uuid, 'Nope', 1)$$,
  'P0001', 'this board is retired — revive it first',
  'the handed-over board is still read-only');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_revive_board',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-0000000000c5'::uuid))
   -> 'data' ->> 'revived'),
  'true',
  'the new owner revives it');

select * from finish();
rollback;
