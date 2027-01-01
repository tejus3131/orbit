-- 0160: a card is created with the people it is for, a mention in its first
-- description tells them, and priority colours are a personal setting.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia',  '5eed0000-0000-4000-8000-000000000003'),
  ('adam', '5eed0000-0000-4000-8000-000000000002'),
  ('ws',   '5eed0000-0000-4000-8001-00000000000a');
insert into ids select 'mia_here',  public.person_of((select v from ids where k = 'ws'), (select v from ids where k = 'mia'));
insert into ids select 'adam_here', public.person_of((select v from ids where k = 'ws'), (select v from ids where k = 'adam'));
insert into ids select 'everyone', id from public.teams
  where workspace_id = (select v from ids where k = 'ws') and kind = 'everyone';
create temp table got (k text primary key, v jsonb) on commit drop;
grant select, insert on ids, got to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;

-- As the web app calls it: under the person's own session.
create function pg_temp.web(p_arg jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  -- An agent's call earlier in this transaction left its mark.
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('mia'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.mcp_create_card(pg_temp.id('mia'), p_arg) into r;
  reset role;
  return r;
end $$;
create function pg_temp.mcp(p_op text, p_arg jsonb, p_ops jsonb default null) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg,
    case when p_ops is not null then array[pg_temp.id('ws')] end, p_ops, null) into r;
  reset role;
  return r->'data';
end $$;

insert into ids select 'board', (pg_temp.mcp('create_board',
  jsonb_build_object('name', 'One go', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'list', (pg_temp.mcp('create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Intake'))->>'list_id')::uuid;

insert into got select 'made', pg_temp.web(jsonb_build_object(
  'list_id', pg_temp.id('list'), 'title', 'all at once', 'priority', 'high',
  'description', 'Ask [Adam](team:' || pg_temp.id('adam_here') || ')',
  'client_op', '62000000-0000-4000-8000-000000000001',
  'assignees', jsonb_build_array(pg_temp.id('adam_here'), pg_temp.id('mia_here'))));
insert into ids select 'card', (v->'data'->>'card_id')::uuid from got where k = 'made';

select is((select count(*)::int from public.card_assignees where card_id = pg_temp.id('card')), 2,
          'the card starts with both people');
select is((select count(*)::int from public.events where card_id = pg_temp.id('card') and kind = 'assignees'), 1,
          'and the timeline says so once');
create function pg_temp.told(p_who text) returns text language sql as $$
  select string_agg(e.kind, ',' order by e.kind)
  from public.notifications n join public.events e on e.id = n.event_id
  where e.card_id = pg_temp.id('card') and n.account_id = pg_temp.id(p_who)
$$;
select is(pg_temp.told('adam'), 'assignment,mention', 'the other person is told of both, the card and the mention');
select is(pg_temp.told('mia'), null, 'the one who made it is not');
select ok(jsonb_array_length((select v->'notifications' from got where k = 'made')) >= 1,
          'the web gets the rows to push');

-- A retry of the same create.
insert into got select 'again', pg_temp.web(jsonb_build_object(
  'list_id', pg_temp.id('list'), 'title', 'all at once',
  'client_op', '62000000-0000-4000-8000-000000000001',
  'assignees', jsonb_build_array(pg_temp.id('adam_here'))));
select is((select v->'data'->>'card_id' from got where k = 'again')::uuid, pg_temp.id('card'), 'a retry answers with the same card');
select is((select v->'notifications' from got where k = 'again'), null, 'and tells nobody twice');

select throws_ok($$select pg_temp.web(jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'never',
                     'assignees', jsonb_build_array(gen_random_uuid())))$$,
                 'P0001', 'ORB_VALIDATION', 'an unknown person refuses the call');
select throws_ok($$select pg_temp.web(jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'never',
                     'assignees', jsonb_build_array(pg_temp.id('everyone'))))$$,
                 'P0001', 'ORB_VALIDATION', 'and so does "everyone"');
select is((select count(*)::int from public.cards where board_id = pg_temp.id('board')), 1, 'neither made a card');

-- An agent that may create cards but not edit them.
select is((pg_temp.mcp('create_card', jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'by an agent',
             'assignees', jsonb_build_array(pg_temp.id('mia_here'))),
             jsonb_build_object(pg_temp.id('ws')::text, jsonb_build_array('create_card')))->>'card_id') is not null, true,
          'creating a card for someone needs only create_card');

-- ── priority colours ────────────────────────────────────────────────────
-- Null since 0174: never chosen, which the app shows as off.
select is((select priority_colors from public.accounts where id = pg_temp.id('mia')), null, 'off until turned on');
create function pg_temp.colour(p_who text) returns int language plpgsql as $$
declare n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('mia'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.accounts set priority_colors = true where id = pg_temp.id(p_who);
  get diagnostics n = row_count;
  reset role;
  return n;
end $$;
select is(pg_temp.colour('mia'), 1, 'a person sets their own');
select is(pg_temp.colour('adam'), 0, 'and nobody else''s');
select has_trigger('public', 'accounts', 'rt_user_broadcast_profile', 'other devices still hear of it');

select * from finish();
rollback;
