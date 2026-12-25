-- 0163: an agent reads what waits for its human, inside its connection's
-- boundary, and only the questions nobody has answered.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
grant select, insert on ids to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
create function pg_temp.mcp(p_op text, p_arg jsonb default '{}', p_scope uuid[] default null, p_ws_ops jsonb default null)
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg, p_scope, p_ws_ops, null) into r;
  reset role;
  return r->'data';
end $$;
insert into ids select 'board', (pg_temp.mcp('create_board',
  jsonb_build_object('name', 'Waiting', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'list', (pg_temp.mcp('create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Queue'))->>'list_id')::uuid;
insert into ids select 'c', (pg_temp.mcp('create_card',
  jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'Ship it'))->>'card_id')::uuid;
create function pg_temp.ask(p text) returns void language sql as $$
  select pg_temp.mcp('ask_on_card', jsonb_build_object('card_id', pg_temp.id('c'), 'question', p,
    'choices', '["Yes","No"]'::jsonb, 'recommended', 'Yes')) $$;
create function pg_temp.mine(p_scope uuid[] default null, p_ws_ops jsonb default null) returns jsonb language sql as $$
  select c from jsonb_array_elements(pg_temp.mcp('list_waiting_cards', '{}', p_scope, p_ws_ops)->'items') c
   where c->>'id' = pg_temp.id('c')::text $$;

select is(pg_temp.mine(), null, 'a card that waits for nobody is not listed');

select pg_temp.ask('Which logo?');
select pg_temp.ask('Which colour?');
select is(pg_temp.mine()->>'title', 'Ship it', 'one that waits is');
select is(jsonb_array_length(pg_temp.mine()->'questions'), 2, 'with both open questions');

select is(pg_temp.mine('{}'::uuid[], '{}'), null, 'a connection to no workspace gets none');
select is(pg_temp.mine(array[pg_temp.id('ws')], jsonb_build_object(pg_temp.id('ws'), '["list_boards"]'::jsonb)), null,
  'nor one that may not read cards there');

select set_config('orbit.agent', '', true), set_config('request.jwt.claims',
  jsonb_build_object('sub', pg_temp.id('mia'), 'role', 'authenticated')::text, true);
select public.answer_card_question(pg_temp.id('c'), (select (questions->0->>'id')::uuid from public.cards where id = pg_temp.id('c')), 'Yes');
select is(pg_temp.mine()->'questions'->0->>'question', 'Which colour?', 'an answered question is left out');
select is(jsonb_array_length(pg_temp.mine()->'questions'), 1, 'and only the open one stays');

select * from finish();
rollback;
