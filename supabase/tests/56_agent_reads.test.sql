-- 0154: card briefs say when a card last changed and how its last comment
-- starts, rows keep the name of the connection that made them, and
-- create_card takes tags. Through mcp_exec, as the edge function calls it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
grant select, insert on ids to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;

insert into public.api_tokens (user_id, name, token_hash)
values (pg_temp.id('mia'), 'Triage bot', 'agent-reads-test');
insert into ids select 'token', id from public.api_tokens where token_hash = 'agent-reads-test';

create function pg_temp.mcp(p_op text, p_arg jsonb default '{}', p_token uuid default null) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg, null, null, p_token) into r;
  set local role service_role;
  return r->'data';
end $$;

insert into ids select 'board', (pg_temp.mcp('create_board',
  jsonb_build_object('name', 'Agent reads', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'list', (pg_temp.mcp('create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Intake'))->>'list_id')::uuid;
insert into ids select 'tag', (pg_temp.mcp('create_tag',
  jsonb_build_object('workspace_id', pg_temp.id('ws'), 'name', 'zqreads'))->>'tag_id')::uuid;

-- ── tags on create_card ─────────────────────────────────────────────────
insert into ids select 'a', (pg_temp.mcp('create_card', jsonb_build_object(
  'list_id', pg_temp.id('list'), 'title', 'a', 'description', repeat('x', 50),
  'tag_ids', jsonb_build_array(pg_temp.id('tag'))))->>'card_id')::uuid;
insert into ids select 'b', (pg_temp.mcp('create_card', jsonb_build_object(
  'list_id', pg_temp.id('list'), 'title', 'b'))->>'card_id')::uuid;
select is(pg_temp.mcp('get_card', jsonb_build_object('card_id', pg_temp.id('a')))->'tags'->0->>'name', 'zqreads',
          'create_card tags the card');
select is((select count(*)::int from public.events where card_id = pg_temp.id('a') and kind = 'tags'), 1,
          'and the timeline says so');
select is(pg_temp.mcp('get_card', jsonb_build_object('card_id', pg_temp.id('b')))->'tags', '[]'::jsonb,
          'without tag_ids a card has none');
select throws_ok($$select pg_temp.mcp('create_card', jsonb_build_object('list_id', pg_temp.id('list'),
                     'title', 'never', 'tag_ids', jsonb_build_array(gen_random_uuid())))$$,
                 'P0001', 'ORB_VALIDATION', 'an unknown tag refuses the call');
select is((select count(*)::int from public.cards where board_id = pg_temp.id('board')), 2, 'and makes no card');

-- ── the brief ───────────────────────────────────────────────────────────
create function pg_temp.brief(p_card text, p jsonb default '{}') returns jsonb language sql as $$
  select i from jsonb_array_elements(pg_temp.mcp('get_cards',
    jsonb_build_object('list_id', pg_temp.id('list')) || p)->'items') i
  where (i->>'id')::uuid = pg_temp.id(p_card)
$$;
select ok(pg_temp.brief('a')->>'last_comment' is null, 'no comment yet');
-- Everything here shares one now(): put the cards in the past by hand.
reset role;
set local session_replication_role = replica;
update public.cards set updated_at = '2020-01-01T00:00:00Z' where board_id = pg_temp.id('board');
update public.events set created_at = '2020-01-01T00:00:00Z' where board_id = pg_temp.id('board');
set local session_replication_role = origin;
select is((pg_temp.brief('a')->>'updated_at')::timestamptz, '2020-01-01T00:00:00Z'::timestamptz, 'updated_at is the last change');
select ok(pg_temp.brief('a', '{"updated_since":"2020-01-02"}') is null, 'updated_since leaves out an older card');
select ok(pg_temp.brief('a', '{"updated_since":"2020-01-01T00:00:00Z"}') is not null, 'the bound itself is included');

insert into ids select 'comment', (pg_temp.mcp('add_comment', jsonb_build_object(
  'card_id', pg_temp.id('a'), 'body', E'\n\nstate=done ' || repeat('y', 300) || E'\nsecond line'),
  pg_temp.id('token'))->>'comment_id')::uuid;
select ok(pg_temp.brief('a', '{"updated_since":"2020-01-02"}') is not null, 'a comment counts as a change');
select ok(pg_temp.brief('b', '{"updated_since":"2020-01-02"}') is null, 'on that card only');
select is(length(pg_temp.brief('a')->>'last_comment'), 200, 'the last comment''s first line, cut');
select matches(pg_temp.brief('a')->>'last_comment', '^state=done y+$', 'leading blank lines and later lines left out');
select is(pg_temp.brief('a', '{"description_chars":10}')->>'description', repeat('x', 10) || '…', 'description_chars cuts');
select is(pg_temp.brief('a', '{"description_chars":50}')->>'description', repeat('x', 50), 'and leaves a short one whole');
select throws_ok($$select pg_temp.brief('a', '{"updated_since":"yesterday-ish"}')$$, 'P0001', 'ORB_VALIDATION',
                 'a bad time is refused');

-- ── which connection ────────────────────────────────────────────────────
select is(pg_temp.mcp('list_comments', jsonb_build_object('card_id', pg_temp.id('a')))->'items'->0->>'connection_name',
          'Triage bot', 'list_comments names the connection');
select ok(pg_temp.mcp('resolve_card', jsonb_build_object('card_id', pg_temp.id('a')), pg_temp.id('token')) is not null
          and (select i->>'connection_name' from jsonb_array_elements(
                 pg_temp.mcp('get_card_events', jsonb_build_object('card_id', pg_temp.id('a')))->'items') i
               where i->>'kind' = 'resolved') = 'Triage bot', 'and get_card_events');
select ok(pg_temp.mcp('post_board_message', jsonb_build_object('board_id', pg_temp.id('board'), 'body', 'hello'),
            pg_temp.id('token')) is not null
          and pg_temp.mcp('list_board_messages', jsonb_build_object('board_id', pg_temp.id('board')))
                ->'items'->0->>'connection_name' = 'Triage bot', 'and list_board_messages');

-- A person's own write can not pass for an agent's.
reset role;
select set_config('orbit.agent', '', true), set_config('orbit.connection', 'Triage bot', true) \gset x_
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('mia'), 'role', 'authenticated')::text, true) \gset y_
set local role authenticated;
insert into public.events (actor_id, kind, entity_type, entity_id, board_id, card_id, workspace_id, connection_name)
values (public.person_of(pg_temp.id('ws'), pg_temp.id('mia')), 'renamed', 'card', pg_temp.id('b'),
        pg_temp.id('board'), pg_temp.id('b'), pg_temp.id('ws'), 'Forged');
reset role;
select ok((select connection_name is null from public.events
           where card_id = pg_temp.id('b') order by id desc limit 1), 'a connection name cannot be forged');

select * from finish();
rollback;
