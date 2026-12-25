-- 0156: the order of a board's lists, several of them in one column, and a
-- list that finishes the cards moved into it (ADR-0037).
begin;
create extension if not exists pgtap with schema extensions;

select plan(37);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
grant select, insert on ids to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;

insert into public.api_tokens (user_id, name, token_hash)
values (pg_temp.id('mia'), 'Layout bot', 'layout-test');
insert into ids select 'token', id from public.api_tokens where token_hash = 'layout-test';

create function pg_temp.mcp(p_op text, p_arg jsonb default '{}', p_ops jsonb default null) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg, null, p_ops, pg_temp.id('token')) into r;
  return r->'data';
end $$;
create function pg_temp.move(p_list text, p_rest jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.mcp('move_list', jsonb_build_object('list_id', pg_temp.id(p_list)) || p_rest) $$;
create function pg_temp.at(p_key text, p_list text) returns jsonb language sql as $$
  select jsonb_build_object(p_key, pg_temp.id(p_list)) $$;
-- The board as get_board tells it: "1:A 2:B 2:C" is A alone, then B over C.
create function pg_temp.shape() returns text language sql as $$
  select string_agg((l->>'column') || ':' || (l->>'name'), ' ' order by o)
  from jsonb_array_elements(pg_temp.mcp('get_board', pg_temp.at('board_id', 'board'))->'lists')
       with ordinality t(l, o) $$;

insert into ids select 'board', (pg_temp.mcp('create_board',
  jsonb_build_object('name', 'Layout', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
reset role;
delete from public.lists where board_id = pg_temp.id('board');
insert into ids select n, (pg_temp.mcp('create_list',
  pg_temp.at('board_id', 'board') || jsonb_build_object('name', n))->>'list_id')::uuid
from unnest(array['A', 'B', 'C', 'D']) n;

-- ── order ───────────────────────────────────────────────────────────────
select is(pg_temp.shape(), '1:A 2:B 3:C 4:D', 'every new list has a column of its own, at the end');
select is(pg_temp.move('D', pg_temp.at('before_list_id', 'A'))->'lists'->0->>'name', 'D', 'the answer is the new order');
select is(pg_temp.shape(), '1:D 2:A 3:B 4:C', 'a list goes before another');
select is(pg_temp.move('D', pg_temp.at('after_list_id', 'C'))->>'moved', 'true', 'and after the last');
select is(pg_temp.shape(), '1:A 2:B 3:C 4:D', 'which puts it at the end');
select is(pg_temp.move('B', pg_temp.at('after_list_id', 'A'))->>'moved', 'false', 'a list already there stays');
select is((select count(*)::int from public.events where board_id = pg_temp.id('board') and kind = 'list.moved'), 2,
          'only a real move is in the activity');

-- ── several lists in one column ─────────────────────────────────────────
select is(pg_temp.move('C', pg_temp.at('after_list_id', 'A') || '{"stack":true}')->>'moved', 'true', 'C goes under A');
select is(pg_temp.shape(), '1:A 1:C 2:B 3:D', 'they share a column');
select lives_ok($$select pg_temp.move('D', pg_temp.at('before_list_id', 'C') || '{"stack":true}')$$, 'a third between them');
select is(pg_temp.shape(), '1:A 1:D 1:C 2:B', 'three in one column, in the order asked for');
select lives_ok($$select pg_temp.move('C', pg_temp.at('before_list_id', 'A') || '{"stack":true}')$$, 'reordered inside it');
select is(pg_temp.shape(), '1:C 1:A 1:D 2:B', 'the bottom one is on top');
select lives_ok($$select pg_temp.move('B', pg_temp.at('before_list_id', 'D'))$$, 'without stack');
select is(pg_temp.shape(), '1:B 2:C 2:A 2:D', 'a list goes beside the whole column, never into the middle');
select lives_ok($$select pg_temp.move('A')$$, 'with no other list named');
select is(pg_temp.shape(), '1:B 2:C 2:D 3:A', 'a list leaves its column and stands right after it');
select is(pg_temp.move('A')->>'moved', 'false', 'one that has its own column already stays');
select is((select array_agg(name order by position) from public.lists where board_id = pg_temp.id('board')),
          array['B', 'C', 'D', 'A'], 'position alone gives the same order');
select is(pg_temp.mcp('delete_list', pg_temp.at('list_id', 'C'))->>'deleted', 'true', 'the top list of a column is deleted');
select is(pg_temp.shape(), '1:B 2:D 3:A', 'the one under it keeps the column');

-- Halving the gap runs out of room after about fifty moves.
do $$ begin
  for i in 1..80 loop
    perform pg_temp.move('A', pg_temp.at('after_list_id', 'B'));
    perform pg_temp.move('D', pg_temp.at('after_list_id', 'B'));
  end loop;
end $$;
select is(pg_temp.shape(), '1:B 2:D 3:A', 'the order holds after many moves into the same gap');
select is((select count(distinct position)::int from public.lists where board_id = pg_temp.id('board') and deleted_at is null), 3,
          'and no two lists share a place');

-- ── refusals ────────────────────────────────────────────────────────────
select throws_ok($$select pg_temp.move('A', pg_temp.at('before_list_id', 'A'))$$, 'P0001', 'ORB_VALIDATION', 'not next to itself');
select throws_ok($$select pg_temp.move('A', '{"stack":true}')$$, 'P0001', 'ORB_VALIDATION', 'stack needs a list');
select throws_ok($$select pg_temp.move('A', pg_temp.at('before_list_id', 'B') || pg_temp.at('after_list_id', 'D'))$$,
                 'P0001', 'ORB_VALIDATION', 'one place, not two');
select throws_ok($$select pg_temp.move('A', pg_temp.at('before_list_id', 'board'))$$, 'P0001', 'ORB_NOT_FOUND', 'only lists of this board');
select throws_ok($$select pg_temp.mcp('move_list', pg_temp.at('list_id', 'A'), jsonb_build_object(pg_temp.id('ws')::text, '["get_board"]'::jsonb))$$,
                 'P0001', 'ORB_OUT_OF_SCOPE', 'not without "update lists"');

-- ── a list that finishes cards ──────────────────────────────────────────
insert into ids select n, (pg_temp.mcp('create_card',
  pg_temp.at('list_id', 'A') || jsonb_build_object('title', n))->>'card_id')::uuid
from unnest(array['there', 'also there']) n;
insert into ids select 'new', (pg_temp.mcp('create_card',
  pg_temp.at('list_id', 'B') || '{"title":"new"}')->>'card_id')::uuid;
select is(pg_temp.mcp('update_list', pg_temp.at('list_id', 'A') || '{"resolves_cards":true}')->>'resolves_cards', 'true', 'turned on');
select is((select count(*)::int from public.cards where list_id = pg_temp.id('A') and resolved_at is null), 2,
          'cards already in the list stay open');
select is((select l->>'resolves_cards' from jsonb_array_elements(pg_temp.mcp('get_board', pg_temp.at('board_id', 'board'))->'lists') l
           where l->>'name' = 'A'), 'true', 'agents are told by get_board');
select is(pg_temp.mcp('move_card', pg_temp.at('card_id', 'there') || pg_temp.at('list_id', 'A') || '{"position":9}')->>'resolved', 'false',
          'a card moved inside the list stays open');
select throws_ok($$select pg_temp.mcp('move_card', pg_temp.at('card_id', 'new') || pg_temp.at('list_id', 'A'),
                   jsonb_build_object(pg_temp.id('ws')::text, '["move_card"]'::jsonb))$$,
                 'P0001', 'ORB_OUT_OF_SCOPE', 'an agent that may not resolve cannot do it by moving');
select is(pg_temp.mcp('move_card', pg_temp.at('card_id', 'new') || pg_temp.at('list_id', 'A'))->>'resolved', 'true', 'a card that arrives is resolved');
select ok((select resolved_at is not null and resolved_by is not null from public.cards where id = pg_temp.id('new')), 'as if resolved by hand');
select lives_ok($$select pg_temp.mcp('unresolve_card', pg_temp.at('card_id', 'new'))$$, 'it can be reopened');
select ok((select resolved_at is null and list_id = pg_temp.id('A') from public.cards where id = pg_temp.id('new')), 'and stays in the list, open');

select * from finish();
rollback;
