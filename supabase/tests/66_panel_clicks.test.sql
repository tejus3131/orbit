-- 0164: a click in a panel counts as the person's only where they said so, only
-- with a code, and only once. Everything else stays the agent's.
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
create temp table codes (k text primary key, v text) on commit drop;
grant select, insert, update on ids, codes to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
create function pg_temp.code(p text) returns text language sql as $$ select v from codes where k = p $$;

insert into public.api_tokens (user_id, name, token_hash, workspace_ops) values
  (pg_temp.id('mia'), 'Claude', 'clicks-on', '{"*":["show_panel","panel_clicks"]}'),
  (pg_temp.id('mia'), 'Other', 'clicks-other', '{"*":["show_panel","panel_clicks"]}'),
  (pg_temp.id('mia'), 'Off', 'clicks-off', '{"*":["show_panel"]}'),
  (pg_temp.id('mia'), 'Old', 'clicks-old', null);
insert into ids select token_hash, id from public.api_tokens where token_hash like 'clicks-%';

create function pg_temp.mcp(p_op text, p_arg jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg, null, null, pg_temp.id('clicks-on')) into r;
  reset role;
  return r->'data';
end $$;
create function pg_temp.click(p_code text, p_op text, p_arg jsonb default '{}', p_token text default 'clicks-on',
                              p_scope uuid[] default null, p_ws_ops jsonb default null)
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.panel_click_exec(pg_temp.id('mia'), pg_temp.id(p_token), p_code, p_op, p_arg, p_scope, p_ws_ops) into r;
  reset role;
  return r;
end $$;

insert into ids select 'board', (pg_temp.mcp('create_board',
  jsonb_build_object('name', 'Clicks', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'list', (pg_temp.mcp('create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Queue'))->>'list_id')::uuid;
insert into ids select 'c', (pg_temp.mcp('create_card',
  jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'Ship it'))->>'card_id')::uuid;
insert into ids select 'q', (pg_temp.mcp('ask_on_card', jsonb_build_object('card_id', pg_temp.id('c'),
  'question', 'Which day?', 'choices', '["Mon","Tue"]'::jsonb, 'recommended', 'Mon'))->>'question_id')::uuid;
create function pg_temp.answer(p text) returns jsonb language sql as $$
  select jsonb_build_object('card_id', pg_temp.id('c'), 'question_id', pg_temp.id('q'), 'answer', p) $$;
create function pg_temp.say(p text) returns jsonb language sql as $$
  select jsonb_build_object('card_id', pg_temp.id('c'), 'body', p) $$;

-- ── who gets a code ─────────────────────────────────────────────────────
select throws_ok($$select pg_temp.click(null, null, '{}', 'clicks-off')$$, 'P0001', 'ORB_OUT_OF_SCOPE', 'no code without the tick');
select throws_ok($$select pg_temp.click(null, null, '{}', 'clicks-old')$$, 'P0001', 'ORB_OUT_OF_SCOPE', 'nor for a connection older than permission lists');
select throws_ok($$select pg_temp.mcp('answer_card_question', pg_temp.answer('Mon'))$$, 'P0001', 'ORB_FORBIDDEN', 'the agent itself cannot answer, tick or not');
insert into codes select 'one', pg_temp.click(null, null)->>'code';
select ok(length(pg_temp.code('one')) = 64, 'with it the panel gets one');
select is((select count(*)::int from public.panel_codes where code_hash = pg_temp.code('one')), 0, 'and only its hash is kept');
set local role authenticated;
select throws_ok('select * from public.panel_codes', '42501', null, 'nobody signed in can read them');
select throws_ok($$select public.panel_click_exec(null, null)$$, '42501', null, 'or click past the server');
reset role;

-- ── what does not work ──────────────────────────────────────────────────
select is(pg_temp.click('made up', 'add_comment', pg_temp.say('x'))->>'stale', 'true', 'a made-up code does nothing');
select is(pg_temp.click(pg_temp.code('one'), 'add_comment', pg_temp.say('x'), 'clicks-other')->>'stale', 'true', 'nor does another connection''s');
select throws_ok($$select pg_temp.click(pg_temp.code('one'), 'delete_board', jsonb_build_object('board_id', pg_temp.id('board')))$$, 'P0001', 'ORB_VALIDATION', 'a panel cannot retire a board');
select throws_ok($$select pg_temp.click(pg_temp.code('one'), 'answer_card_question', pg_temp.answer('Mon'), 'clicks-on', '{}'::uuid[], '{}')$$, 'P0001', 'ORB_OUT_OF_SCOPE', 'nor reach past the connection''s workspaces');
select is((select count(*)::int from public.messages where card_id = pg_temp.id('c')), 0, 'and nothing was written');

-- ── a click ─────────────────────────────────────────────────────────────
insert into codes select 'two', pg_temp.click(pg_temp.code('one'), 'answer_card_question', pg_temp.answer('Tue'))->>'code';
select ok(pg_temp.code('two') <> pg_temp.code('one'), 'a refused click left the code good, and a click gives the next one');
select is((select questions->0->>'answer' from public.cards where id = pg_temp.id('c')), 'Tue', 'the question is answered');
select is((select needs_you from public.cards where id = pg_temp.id('c')), false, 'and the card waits no more');
select results_eq(
  $$select agent, connection_name from public.messages where card_id = pg_temp.id('c')$$,
  $$values (false, 'Claude'::text)$$, 'the answer is the person''s, in Claude');
select is(pg_temp.click(pg_temp.code('one'), 'add_comment', pg_temp.say('again'))->>'stale', 'true', 'a code works once');
select is((select count(*)::int from public.messages where card_id = pg_temp.id('c')), 1, 'and the second time writes nothing');

insert into codes select 'three', pg_temp.click(pg_temp.code('two'), 'resolve_card', jsonb_build_object('card_id', pg_temp.id('c')))->>'code';
select results_eq(
  $$select agent, connection_name from public.events where card_id = pg_temp.id('c') and kind = 'resolved'$$,
  $$values (false, 'Claude'::text)$$, 'an everyday click is theirs too');

-- ── what stays the same ─────────────────────────────────────────────────
select pg_temp.mcp('add_comment', pg_temp.say('from the agent'));
select results_eq(
  $$select agent, connection_name from public.messages where card_id = pg_temp.id('c') and body = 'from the agent'$$,
  $$values (true, 'Claude'::text)$$, 'the agent''s own call after a click is still the agent''s');

update public.panel_codes set expires_at = now() - interval '1 minute';
select is(pg_temp.click(pg_temp.code('three'), 'add_comment', pg_temp.say('late'))->>'stale', 'true', 'an old code does nothing');
update public.api_tokens set workspace_ops = '{"*":["show_panel"]}' where id = pg_temp.id('clicks-on');
select throws_ok($$select pg_temp.click(pg_temp.code('three'), 'add_comment', pg_temp.say('late'))$$, 'P0001', 'ORB_OUT_OF_SCOPE', 'unticking works at once');

select set_config('orbit.agent', '', true), set_config('orbit.connection', '', true),
       set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.id('mia'), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into ids select 'web', (public.mcp_add_comment(pg_temp.id('mia'), pg_temp.say('from the web'))->'data'->>'comment_id')::uuid;
reset role;
select is((select connection_name from public.messages where id = pg_temp.id('web')), null, 'what is typed in Orbit names no connection');
select is((select count(*)::int from public.messages where card_id = pg_temp.id('c') and body in ('x', 'again', 'late')), 0, 'no refused click left a trace');

-- ── a card that waits without a question (0165) ─────────────────────────
update public.api_tokens set workspace_ops = '{"*":["show_panel","panel_clicks"]}' where id = pg_temp.id('clicks-on');
select pg_temp.mcp('unresolve_card', jsonb_build_object('card_id', pg_temp.id('c')));
select pg_temp.mcp('set_card_status', jsonb_build_object('card_id', pg_temp.id('c'), 'line', 'Sign in', 'needs_you', true));
insert into codes select 'clear', pg_temp.click(null, null)->>'code';
select lives_ok($$select pg_temp.click(pg_temp.code('clear'), 'set_card_status', jsonb_build_object('card_id', pg_temp.id('c'), 'needs_you', false))$$, 'a click clears it');
select is((select needs_you::text || '|' || status_line from public.cards where id = pg_temp.id('c')), 'false|Sign in', 'and leaves its line');
select is((select agent from public.events where card_id = pg_temp.id('c') and kind = 'status_set' order by id desc limit 1), false, 'as the person');
select * from finish();
rollback;
