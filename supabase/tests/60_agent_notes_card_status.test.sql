-- 0158: a status line and "needs you" on the card, and notes for agents that
-- are no comments. Through mcp_exec, as the edge function calls it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
create temp table got (k text primary key, v jsonb) on commit drop;
grant select, insert on ids, got to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
create function pg_temp.got(p text) returns jsonb language sql as $$ select v from got where k = p $$;

insert into public.api_tokens (user_id, name, token_hash)
values (pg_temp.id('mia'), 'Triage bot', 'notes-test');
insert into ids select 'token', id from public.api_tokens where token_hash = 'notes-test';

create function pg_temp.mcp(p_op text, p_arg jsonb default '{}') returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg, null, null, pg_temp.id('token')) into r;
  set local role service_role;
  return r->'data';
end $$;
create function pg_temp.card(p text) returns jsonb language sql as $$ select jsonb_build_object('card_id', pg_temp.id(p)) $$;

insert into ids select 'board', (pg_temp.mcp('create_board',
  jsonb_build_object('name', 'Notes', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'list', (pg_temp.mcp('create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Queue'))->>'list_id')::uuid;
insert into ids select 'list2', (pg_temp.mcp('create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Doing'))->>'list_id')::uuid;
insert into ids select 'c', (pg_temp.mcp('create_card', jsonb_build_object(
  'list_id', pg_temp.id('list'), 'title', 'c'))->>'card_id')::uuid;
create function pg_temp.need() returns boolean language sql as $$ select needs_you from public.cards where id = pg_temp.id('c') $$;
create function pg_temp.status(p jsonb) returns jsonb language sql as $$ select pg_temp.mcp('set_card_status', pg_temp.card('c') || p) $$;
-- The same person in the web app: no token, so no agent.
create function pg_temp.web(p_op text, p_arg jsonb) returns void language plpgsql as $$
begin
  perform set_config('orbit.agent', '', true), set_config('orbit.connection', '', true),
          set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.id('mia'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute format('select public.mcp_%I($1, $2)', p_op) using pg_temp.id('mia'), p_arg;
  set local role service_role;
end $$;

-- ── status line and needs you ───────────────────────────────────────────
select is(pg_temp.status('{"line":"  Fix is\n in review ","needs_you":true}') - 'card_id',
          '{"status_line":"Fix is in review","needs_you":true}'::jsonb, 'one line of plain text, and the flag');
select is(pg_temp.mcp('get_card', pg_temp.card('c'))->>'status_line', 'Fix is in review', 'get_card has the line');
select is(pg_temp.mcp('get_cards', jsonb_build_object('list_id', pg_temp.id('list')))->'items'->0->'needs_you', 'true'::jsonb, 'and the brief the flag');
select is((pg_temp.mcp('get_card', pg_temp.card('c'))->>'comments')::int, 0, 'it is no comment');
select is(pg_temp.status('{"line":"Waiting for CI"}')->'needs_you', 'true'::jsonb, 'a new line alone keeps the flag');
select throws_ok($$select pg_temp.status(jsonb_build_object('line', repeat('x', 141)))$$, 'P0001', 'ORB_VALIDATION', 'at most 140 characters');
select throws_ok($$select pg_temp.status('{}')$$, 'P0001', 'ORB_VALIDATION', 'nothing to set is said');
select pg_temp.mcp('add_comment', pg_temp.card('c') || '{"body":"still on it"}');
select ok(pg_temp.need(), 'an agent''s comment does not clear the flag');
select pg_temp.mcp('move_card', pg_temp.card('c') || jsonb_build_object('list_id', pg_temp.id('list2')));
select ok(pg_temp.need(), 'nor its move');
select pg_temp.web('add_comment', pg_temp.card('c') || '{"body":"yes, go"}');
select ok(not pg_temp.need(), 'a person''s comment does');
select pg_temp.status('{"needs_you":true}');
select pg_temp.web('move_card', pg_temp.card('c') || jsonb_build_object('list_id', pg_temp.id('list2'), 'position', 5));
select ok(pg_temp.need(), 'reordering inside the list is no answer');
select pg_temp.web('move_card', pg_temp.card('c') || jsonb_build_object('list_id', pg_temp.id('list')));
select ok(not pg_temp.need(), 'a person''s move to another list is');
select pg_temp.status('{"needs_you":true}');
select pg_temp.mcp('resolve_card', pg_temp.card('c'));
select ok(not pg_temp.need(), 'a finished card waits for nobody');
select throws_ok($$select pg_temp.status('{"needs_you":true}')$$, 'P0001', 'ORB_PRECONDITION', 'and cannot be made to');
select pg_temp.mcp('unresolve_card', pg_temp.card('c'));

-- ── notes ───────────────────────────────────────────────────────────────
insert into got select 'before', jsonb_build_object(
  'events', (select count(*) from public.events), 'messages', (select count(*) from public.messages),
  'notifications', (select count(*) from public.notifications));
select is(pg_temp.mcp('get_notes', pg_temp.card('c'))->>'version', '0', 'no notes yet is version 0');
select is(pg_temp.mcp('set_notes', pg_temp.card('c') || '{"text":"worktree: a","expected_version":0}')->>'version', '1', 'the first write');
select throws_ok($$select pg_temp.mcp('set_notes', pg_temp.card('c') || '{"text":"b","expected_version":0}')$$, 'P0001', 'ORB_CONFLICT', 'a second first write is refused');
select is(pg_temp.mcp('set_notes', pg_temp.card('c') || '{"text":"b","expected_version":1}')->>'version', '2', 'the version it read lets it write');
select throws_ok($$select pg_temp.mcp('set_notes', pg_temp.card('c') || '{"text":"c","expected_version":1}')$$, 'P0001', 'ORB_CONFLICT', 'an old one does not');
select pg_temp.mcp('append_note', pg_temp.card('c') || '{"text":"tests pass"}');
select matches(pg_temp.mcp('get_notes', pg_temp.card('c'))->>'text', E'^b\n- \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC: tests pass$', 'append adds a dated line');
select is(pg_temp.mcp('get_notes', pg_temp.card('c'))->>'connection_name', 'Triage bot', 'and says which agent');
select is((pg_temp.mcp('get_card', pg_temp.card('c'))->>'notes_version')::int, 3, 'get_card says there are notes');
select throws_ok($$select pg_temp.mcp('append_note', pg_temp.card('c') || jsonb_build_object('text', repeat('x', 19990)))$$, 'P0001', 'ORB_VALIDATION', 'the size has a cap');
select pg_temp.mcp('append_note', jsonb_build_object('board_id', pg_temp.id('board'), 'text', 'rules'));
select is((pg_temp.mcp('get_board', jsonb_build_object('board_id', pg_temp.id('board')))->'board'->>'notes_version')::int, 1, 'a board has its own');
select throws_ok($$select pg_temp.mcp('get_notes', pg_temp.card('c') || jsonb_build_object('board_id', pg_temp.id('board')))$$, 'P0001', 'ORB_VALIDATION', 'one of the two, not both');
select is(jsonb_build_object(
  'events', (select count(*) from public.events), 'messages', (select count(*) from public.messages),
  'notifications', (select count(*) from public.notifications)), pg_temp.got('before'), 'notes write no comment, no activity and no notification');

-- Someone outside the board sees nothing.
do $$ begin
  perform set_config('request.jwt.claims', '{"sub":"5eed0000-0000-4000-8000-000000000005","role":"authenticated"}', true);
  set local role authenticated;
end $$;
select is((select count(*)::int from public.agent_notes), 0, 'notes are as private as their board');

select * from finish();
rollback;
