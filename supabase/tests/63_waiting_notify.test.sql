-- 0161: a card that waits tells whoever it waits for, once, until it does not.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('olivia', '5eed0000-0000-4000-8000-000000000001'),
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
grant select, insert on ids to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
insert into public.api_tokens (user_id, name, token_hash) values (pg_temp.id('mia'), 'Bot', 'waiting-test');
insert into ids select 'token', id from public.api_tokens where token_hash = 'waiting-test';
create function pg_temp.mcp(p_op text, p_arg jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg, null, null, pg_temp.id('token')) into r;
  reset role;
  return r->'data';
end $$;
create function pg_temp.person(p_who text, p_sql text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('orbit.agent', '', true), set_config('orbit.connection', '', true),
          set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute p_sql into r;
  reset role;
  return r;
end $$;
insert into ids select 'board', (pg_temp.mcp('create_board',
  jsonb_build_object('name', 'Waiting', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'list', (pg_temp.mcp('create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Queue'))->>'list_id')::uuid;
insert into ids select 'c', (pg_temp.mcp('create_card',
  jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'c'))->>'card_id')::uuid;
create function pg_temp.ask(p text) returns void language sql as $$
  select pg_temp.mcp('ask_on_card', jsonb_build_object('card_id', pg_temp.id('c'), 'question', p,
    'choices', '["Yes","No"]'::jsonb, 'recommended', 'Yes')) $$;
create function pg_temp.status(p jsonb) returns void language sql as $$
  select pg_temp.mcp('set_card_status', p || jsonb_build_object('card_id', pg_temp.id('c'))) $$;
create function pg_temp.told(p_who text) returns text[] language sql as $$
  select coalesce(array_agg((e.detail->>'body') order by e.id), '{}')
    from public.notifications n join public.events e on e.id = n.event_id
   where n.account_id = pg_temp.id(p_who) and e.kind = 'waiting' and e.card_id = pg_temp.id('c') and n.seen_at is null $$;
create function pg_temp.waits(p_who text) returns int language sql as $$
  select count(*)::int from jsonb_array_elements(pg_temp.person(p_who, 'select public.my_waiting_cards()')) c
   where c->>'id' = pg_temp.id('c')::text $$;

select pg_temp.status('{"line":"Working"}');
select is(pg_temp.told('mia'), '{}', 'a status line alone tells nobody');
select is(pg_temp.waits('mia'), 0, 'and nothing waits');

select pg_temp.status('{"line":"Which logo?","needs_you":true}');
select is(pg_temp.told('mia'), '{"Which logo?"}', 'the agent''s own person is told');
select is(pg_temp.told('olivia'), '{}', 'someone who is not on the card is not');
select is(pg_temp.waits('mia'), 1, 'the card waits for them');
select is(pg_temp.waits('olivia'), 0, 'and not for the other');
select pg_temp.status('{"line":"Which logo, please?"}');
select is(cardinality(pg_temp.told('mia')), 1, 'new words on a waiting card are no second notice');

select pg_temp.mcp('update_card', jsonb_build_object('card_id', pg_temp.id('c'), 'assignees',
  jsonb_build_array(public.person_of(pg_temp.id('ws'), pg_temp.id('olivia')))));
select pg_temp.ask('Ship it?');
select is(pg_temp.told('mia'), '{"Ship it?"}', 'a question takes the place of the unread notice');
select is(pg_temp.told('olivia'), '{"Ship it?"}', 'whoever is on the card is told');
select is(pg_temp.waits('olivia'), 1, 'and finds it on Home');
select ok((select e.agent from public.notifications n join public.events e on e.id = n.event_id
  where e.kind = 'waiting' and e.card_id = pg_temp.id('c') and n.account_id = pg_temp.id('mia') limit 1), 'it says an agent asked');

select pg_temp.person('olivia', format('select public.answer_card_question(%L, (select (q->>''id'')::uuid from public.cards c,
  jsonb_array_elements(c.questions) q where c.id = %L), ''Yes'')', pg_temp.id('c'), pg_temp.id('c')));
select is(pg_temp.told('mia') || pg_temp.told('olivia'), '{}', 'one answer, and it is read for everyone');
select is(pg_temp.waits('mia') + pg_temp.waits('olivia'), 0, 'nothing waits');

select pg_temp.person('mia', 'select to_jsonb(public.set_agent_notices(false)::text)');
select pg_temp.ask('Again?');
select is(pg_temp.told('mia'), '{"Again?"}', 'a question arrives also with notices from their agents off');
select is(pg_temp.waits('mia'), 1, 'but Home still lists it');
select throws_ok($$insert into public.events (kind, audience, entity_type, entity_id) values ('nonsense', 'inbox', 'card', gen_random_uuid())$$,
  '23514', null, 'the kinds stay a closed list');

select * from finish();
rollback;
