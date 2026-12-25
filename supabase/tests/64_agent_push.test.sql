-- 0162: an agent's notice waits for the app to push it, once.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);
delete from public.agent_pushes;

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values ('mia', '5eed0000-0000-4000-8000-000000000003'), ('ws', '5eed0000-0000-4000-8001-00000000000a');
grant select, insert on ids to service_role;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
create function pg_temp.mcp(p_op text, p_arg jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg) into r;
  reset role;
  return r->'data';
end $$;
create function pg_temp.take() returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.take_agent_pushes();
  reset role;
  return r;
end $$;
insert into ids select 'board', (pg_temp.mcp('create_board', jsonb_build_object('name', 'Push', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'list', (pg_temp.mcp('create_list', jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Queue'))->>'list_id')::uuid;
insert into ids select 'c', (pg_temp.mcp('create_card', jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'c'))->>'card_id')::uuid;
create function pg_temp.ask(p text) returns void language sql as $$
  select pg_temp.mcp('ask_on_card', jsonb_build_object('card_id', pg_temp.id('c'), 'question', p,
    'choices', '["Yes","No"]'::jsonb, 'recommended', 'Yes')) $$;

select pg_temp.ask('No phone?');
select is(pg_temp.take(), '[]', 'nobody without a subscribed device is queued');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values (pg_temp.id('mia'), 'https://push.example.test/agent', 'k', 'a');

select pg_temp.ask('Ship it?');
create temp table got on commit drop as select pg_temp.take() as v;
select is(jsonb_array_length(v), 1, 'the question waits to be pushed') from got;
select is(v->0->>'kind', 'waiting', 'as what it is') from got;
select is(v->0->>'body', 'Ship it?', 'with its words') from got;
select is(v->0->>'actor_id', pg_temp.id('mia')::text, 'and whose agent asked') from got;
select is(pg_temp.take(), '[]', 'it is handed out once');

select pg_temp.ask('Late?');
update public.agent_pushes set created_at = now() - interval '11 minutes';
select is(pg_temp.take(), '[]', 'a late one is dropped');
select is((select count(*)::int from public.agent_pushes), 0, 'and not kept');

set local role authenticated;
select throws_ok('select public.take_agent_pushes()', '42501', null, 'nobody signed in can take them');
reset role;
select * from finish();
rollback;
