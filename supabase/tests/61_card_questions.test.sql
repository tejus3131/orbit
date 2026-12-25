-- 0159: an agent asks, a person answers, and the answer is that person's
-- comment. Questions through mcp_exec, answers as the web app sends them.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
create temp table got (k text primary key, v jsonb) on commit drop;
grant select, insert on ids, got to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
create function pg_temp.got(p text) returns jsonb language sql as $$ select v from got where k = p $$;

insert into public.api_tokens (user_id, name, token_hash)
values (pg_temp.id('mia'), 'Triage bot', 'questions-test');
insert into ids select 'token', id from public.api_tokens where token_hash = 'questions-test';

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
  jsonb_build_object('name', 'Questions', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'list', (pg_temp.mcp('create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Queue'))->>'list_id')::uuid;
insert into ids select 'c', (pg_temp.mcp('create_card', jsonb_build_object(
  'list_id', pg_temp.id('list'), 'title', 'c'))->>'card_id')::uuid;
create function pg_temp.ask(p jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.mcp('ask_on_card', pg_temp.card('c')
    || '{"question":"Ship [it](team:x) today?","choices":["Yes","No","After lunch"],"recommended":"Yes"}' || p) $$;
create function pg_temp.answer(p_q uuid, p_text text, p_who uuid default '5eed0000-0000-4000-8000-000000000003') returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  perform set_config('orbit.agent', '', true), set_config('orbit.connection', '', true),
          set_config('request.jwt.claims', jsonb_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  set local role authenticated;
  r := public.answer_card_question(pg_temp.id('c'), p_q, p_text);
  set local role service_role;
  return r;
end $$;
create function pg_temp.need() returns boolean language sql as $$ select needs_you from public.cards where id = pg_temp.id('c') $$;

-- ── asking ──────────────────────────────────────────────────────────────
insert into got select 'q', pg_temp.ask();
insert into ids select 'q', (pg_temp.got('q')->>'question_id')::uuid;
select is(pg_temp.got('q')->>'asked', 'true', 'a question is asked');
select ok(pg_temp.need(), 'and the card needs a person');
select is(pg_temp.ask()->>'question_id', pg_temp.got('q')->>'question_id', 'asking it again is the same question');
select is((pg_temp.mcp('get_cards', jsonb_build_object('list_id', pg_temp.id('list')))->'items'->0->>'open_questions')::int, 1, 'the brief counts it');
select is(pg_temp.mcp('get_card', pg_temp.card('c'))->'questions'->0->>'recommended', 'Yes', 'get_card shows it');
select is((pg_temp.mcp('get_card', pg_temp.card('c'))->>'comments')::int, 0, 'a question is no comment');
select throws_ok($$select pg_temp.ask('{"choices":["Yes"]}')$$, 'P0001', 'ORB_VALIDATION', 'one choice is no question');
select throws_ok($$select pg_temp.ask('{"choices":["Yes","a","b","c","d"]}')$$, 'P0001', 'ORB_VALIDATION', 'five are too many');
select throws_ok($$select pg_temp.ask('{"choices":["Yes","Yes"]}')$$, 'P0001', 'ORB_VALIDATION', 'the choices differ');
select throws_ok($$select pg_temp.ask('{"recommended":"Maybe"}')$$, 'P0001', 'ORB_VALIDATION', 'the recommended one is a choice');

-- ── answering ───────────────────────────────────────────────────────────
select throws_ok($$select pg_temp.mcp('answer_card_question', pg_temp.card('c'))$$, 'P0001', 'ORB_FORBIDDEN', 'an agent cannot answer');
insert into ids select 'q2', (pg_temp.ask('{"question":"Which colour?"}')->>'question_id')::uuid;
insert into got select 'a', pg_temp.answer(pg_temp.id('q'), 'Yes');
select is((select m.body from public.messages m where m.id = (pg_temp.got('a')->'data'->>'comment_id')::uuid),
          E'> Ship [it] (team:x) today?\n\nYes', 'the comment names the question and the choice');
select is((select m.agent from public.messages m where m.id = (pg_temp.got('a')->'data'->>'comment_id')::uuid), false, 'and is the person''s own');
select ok(pg_temp.need(), 'another question still waits');
select is(pg_temp.mcp('get_card', pg_temp.card('c'))->'questions'->0->>'answer', 'Yes', 'the agent reads the answer');
select isnt(pg_temp.mcp('get_card', pg_temp.card('c'))->'questions'->0->>'answered_by_name', null, 'and who gave it');
select throws_ok($$select pg_temp.answer(pg_temp.id('q'), 'No')$$, 'P0001', 'ORB_CONFLICT', 'one answer per question');
select throws_ok($$select pg_temp.answer(pg_temp.id('q2'), ' ')$$, 'P0001', 'ORB_VALIDATION', 'an answer says something');
select throws_ok($$select pg_temp.answer(pg_temp.id('q2'), 'Yes', '5eed0000-0000-4000-8000-000000000005')$$, 'P0001', 'ORB_NOT_FOUND', 'nobody from outside the board answers');
select pg_temp.answer(pg_temp.id('q2'), 'Green, like the logo');
select ok(not pg_temp.need(), 'with the last answer nothing waits');
select is(pg_temp.mcp('get_card', pg_temp.card('c'))->'questions'->1->>'answer', 'Green, like the logo', 'own words are an answer too');

-- ── limits ──────────────────────────────────────────────────────────────
do $$ begin for i in 1..5 loop perform pg_temp.ask(jsonb_build_object('question', 'n' || i)); end loop; end $$;
select throws_ok($$select pg_temp.ask('{"question":"n6"}')$$, 'P0001', 'ORB_PRECONDITION', 'five open questions are enough');
select throws_ok($$update public.cards set questions = '[{"id":"x"}]' where id = pg_temp.id('c')$$, '23514', null, 'the table holds the shape');
select pg_temp.mcp('resolve_card', pg_temp.card('c'));
select throws_ok($$select pg_temp.ask()$$, 'P0001', 'ORB_PRECONDITION', 'a finished card asks nothing');

select * from finish();
rollback;
