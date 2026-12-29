-- 0167: each connection reads what others did, from a place of its own, and
-- finish_card tells people once. ADR-0040.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('olivia', '5eed0000-0000-4000-8000-000000000001'),
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
grant select, insert on ids to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
insert into public.api_tokens (user_id, name, token_hash)
values (pg_temp.id('mia'), 'A', 'updates-a'), (pg_temp.id('mia'), 'B', 'updates-b');
insert into ids select 'A', id from public.api_tokens where token_hash = 'updates-a';
insert into ids select 'B', id from public.api_tokens where token_hash = 'updates-b';
create function pg_temp.via(p_who text, p_op text, p_arg jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg, null, null, pg_temp.id(p_who)) into r;
  reset role;
  return r->'data';
end $$;
create function pg_temp.person(p_who text, p_sql text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('orbit.agent', '', true), set_config('orbit.connection', '', true), set_config('orbit.connection_id', '', true),
          set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute p_sql into r;
  reset role;
  return r;
end $$;
create function pg_temp.card(p text default 'c') returns jsonb language sql as $$ select jsonb_build_object('card_id', pg_temp.id(p)) $$;
-- What get_updates says, after the moment it waits for late writes.
create function pg_temp.news(p_who text, p_arg jsonb default '{}') returns text[] language plpgsql as $$
declare d jsonb;
begin
  perform pg_sleep(1.05);
  d := pg_temp.via(p_who, 'get_updates', p_arg);
  delete from ids where k = 'pos';
  insert into ids select 'pos', lpad(d->>'position', 32, '0')::uuid;
  return coalesce((select array_agg((i->>'kind') || coalesce(':' || (i->>'body'), '') order by n)
                   from jsonb_array_elements(d->'items') with ordinality t(i, n)), '{}');
end $$;
create function pg_temp.pos() returns text language sql as $$
  select ltrim(replace(v::text, '-', ''), '0') from ids where k = 'pos' $$;
create function pg_temp.told(p_who text) returns text[] language sql as $$
  select coalesce(array_agg(e.kind || ':' || coalesce(e.detail->>'body', '') order by e.id), '{}')
    from public.notifications n join public.events e on e.id = n.event_id
   where n.account_id = pg_temp.id(p_who) and e.board_id = pg_temp.id('board') and n.seen_at is null
     and e.kind <> 'assignment' $$;

-- What the seed says to mia is older than a first call looks back.
update public.events set created_at = now() - interval '8 days' where created_at > now() - interval '8 days';
insert into ids select 'board', (pg_temp.via('A', 'create_board',
  jsonb_build_object('name', 'Updates', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'todo', (pg_temp.via('A', 'create_list', jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Todo'))->>'list_id')::uuid;
insert into ids select 'review', (pg_temp.via('A', 'create_list', jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Review'))->>'list_id')::uuid;
insert into ids select 'c', (pg_temp.via('A', 'create_card', jsonb_build_object('list_id', pg_temp.id('todo'), 'title', 'c'))->>'card_id')::uuid;
insert into ids select 'other', (pg_temp.person('mia', format('select public.mcp_create_card(%L, %L)',
  pg_temp.id('mia'), jsonb_build_object('list_id', pg_temp.id('todo'), 'title', 'other')))->'data'->>'card_id')::uuid;

-- ── get_updates ─────────────────────────────────────────────────────────
select ok((select bool_and(connection_id = pg_temp.id('A')) from public.events where board_id = pg_temp.id('board') and agent), 'what an agent does names its connection');
select ok((select bool_and(connection_id is null) from public.events where board_id = pg_temp.id('board') and not agent), 'what a person does names none');
select is(pg_temp.news('A'), '{}', 'its own doing is no news to it');

select pg_temp.via('A', 'ask_on_card', pg_temp.card() || '{"question":"Ship it?","choices":["Yes","No"],"recommended":"Yes"}');
select pg_temp.person('mia', format('select public.answer_card_question(%L, (select (q->>''id'')::uuid from public.cards c,
  jsonb_array_elements(c.questions) q where c.id = %L), ''Yes'')', pg_temp.id('c'), pg_temp.id('c')));
select is(pg_temp.news('A'), '{answer:Yes}', 'its own person''s answer arrives');
select is(pg_temp.news('B'), '{}', 'but not at a connection that never touched the card');
select is(pg_temp.news('A'), '{answer:Yes}', 'nothing is passed over until the agent says it is done');
select is(pg_temp.news('A', jsonb_build_object('done', pg_temp.pos())), '{}', 'then it moves on');
select is(pg_temp.news('A'), '{}', 'and that is remembered');

select pg_temp.person('mia', format('select public.mcp_add_comment(%L, %L)', pg_temp.id('mia'), pg_temp.card() || '{"body":"use blue"}'));
select pg_temp.person('mia', format('select public.mcp_move_card(%L, %L)', pg_temp.id('mia'), pg_temp.card() || jsonb_build_object('list_id', pg_temp.id('review'))));
select pg_temp.person('mia', format('select public.mcp_add_comment(%L, %L)', pg_temp.id('mia'), pg_temp.card('other') || '{"body":"elsewhere"}'));
select is(pg_temp.news('A'), '{"comment:use blue",moved:Review}', 'comments and moves on its card, and nothing of other cards');
select is(pg_temp.news('A', '{"limit":1}'), '{"comment:use blue"}', 'a page');
select is(pg_temp.news('A', jsonb_build_object('after', pg_temp.pos())), '{moved:Review}', 'the next one, without remembering');
select is(cardinality(pg_temp.news('A')), 2, 'so both are still there');

select pg_temp.person('mia', format('select public.mcp_update_card(%L, %L)', pg_temp.id('mia'), pg_temp.card('other')
  || jsonb_build_object('assignees', jsonb_build_array(public.person_of(pg_temp.id('ws'), pg_temp.id('mia'))))));
select is(pg_temp.news('B'), '{assigned}', 'a card its person takes on reaches every connection');
select is((pg_temp.via('B', 'get_updates', '{}')->'items'->0->>'card_id')::uuid, pg_temp.id('other'), 'and says which');
select is((select count(*)::int from public.notifications n join public.events e on e.id = n.event_id
  where n.account_id = pg_temp.id('mia') and e.board_id = pg_temp.id('board') and n.seen_at is not null and e.kind <> 'waiting'), 0, 'the person''s bell was left alone');
select throws_ok($$select pg_temp.via('A', 'get_updates', '{"done":"x"}')$$, 'P0001', 'ORB_VALIDATION', 'a position is one it was given');
select is(pg_temp.person('olivia', format('select to_jsonb(public.connection_read(%L, 1))', pg_temp.id('A'))), null, 'nobody moves another''s place');

-- ── finish_card ─────────────────────────────────────────────────────────
update public.notifications set seen_at = now() where account_id in (pg_temp.id('mia'), pg_temp.id('olivia'));
insert into ids select 't', (pg_temp.via('A', 'claim_card', pg_temp.card() || '{"ttl_seconds":600}')->>'claim_token')::uuid;
insert into ids values ('op', gen_random_uuid());
create function pg_temp.finish() returns jsonb language sql as $$
  select pg_temp.via('A', 'finish_card', pg_temp.card() || jsonb_build_object('outcome', 'done', 'summary', 'Login works.',
    'list_id', pg_temp.id('todo'), 'claim_token', pg_temp.id('t'), 'client_op', pg_temp.id('op'),
    'links', '[{"url":"https://x.com/pr/1"}]'::jsonb)) $$;
select is(pg_temp.finish()->>'moved', 'true', 'finished, and moved');
select is((select row(c.list_id, c.claim, c.status_line, c.needs_you, jsonb_array_length(c.links))::text from public.cards c where c.id = pg_temp.id('c')),
  row(pg_temp.id('todo'), null::jsonb, 'Done: Login works.', false, 1)::text, 'the card is free, says so, and has the link');
select is(pg_temp.told('mia'), '{"finished:Done: Login works."}', 'its person hears it once');
select is(pg_temp.finish()->>'repeated', 'true', 'a retry');
select is(pg_temp.told('mia'), '{"finished:Done: Login works."}', 'is no second notice');
select is((select count(*)::int from public.messages where card_id = pg_temp.id('c') and body like 'Done:%'), 1, 'nor a second comment');

select pg_temp.via('A', 'finish_card', pg_temp.card() || '{"outcome":"blocked","summary":"I need the key."}');
select is(pg_temp.told('mia'), '{"finished:Done: Login works.","waiting:Blocked: I need the key."}', 'blocked: the card waits for them, said once');

update public.notifications set seen_at = now() where account_id = pg_temp.id('mia');
select pg_temp.person('mia', 'select to_jsonb(public.set_agent_notices(false)::text)');
select pg_temp.via('A', 'finish_card', pg_temp.card() || '{"outcome":"gave_up","summary":"No way in."}');
select is(pg_temp.told('mia'), '{}', 'with notices from their agents off, a finish is quiet');
select throws_ok($$select pg_temp.via('A', 'finish_card', pg_temp.card() || '{"outcome":"done","summary":" "}')$$, 'P0001', 'ORB_VALIDATION', 'a finish says something');
insert into ids select 't2', (pg_temp.via('B', 'claim_card', pg_temp.card() || '{"ttl_seconds":600}')->>'claim_token')::uuid;
select throws_ok($$select pg_temp.via('A', 'finish_card', pg_temp.card() || '{"outcome":"done","summary":"x"}')$$, 'P0001', 'ORB_CONFLICT', 'not a card another holds');
select throws_ok($$select pg_temp.person('mia', format('select to_jsonb(public.notify_finished(%L, %L)::text)', pg_temp.id('c'), pg_temp.id('c')))$$,
  'P0001', 'ORB_FORBIDDEN', 'a person cannot send that notice');
select is((select claim->>'connection_name' from public.cards where id = pg_temp.id('c')), 'B', 'and the claim stands');

select * from finish();
rollback;
