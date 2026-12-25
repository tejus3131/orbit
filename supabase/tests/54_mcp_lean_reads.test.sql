-- #352: MCP reads show open cards by default and carry a brief, one card
-- is read in full on its own, and comments start from either end.
-- Everything goes through mcp_exec, as the edge function calls it. The
-- rows are this file's own, on the seed's people. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

-- Mia (member) makes a board of her own; Otto has no membership anywhere.
create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia',  '5eed0000-0000-4000-8000-000000000003'),
  ('otto', '5eed0000-0000-4000-8000-000000000005'),
  ('ws',   '5eed0000-0000-4000-8001-00000000000a');
grant select, insert on ids to service_role, authenticated;

create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
create function pg_temp.mcp(p_user text, p_op text, p_arg jsonb default '{}', p_ops jsonb default null) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id(p_user), p_op, p_arg,
    case when p_ops is not null then array[pg_temp.id('ws')] end, p_ops) into r;
  set local role service_role;
  return r->'data';
end $$;
create function pg_temp.numbers(p jsonb) returns int[] language sql as $$
  select coalesce(array_agg((i->>'number')::int order by n), '{}')
  from jsonb_array_elements(p->'items') with ordinality t(i, n)
$$;
create function pg_temp.keys(p jsonb) returns text[] language sql as $$
  select array_agg(k order by k) from jsonb_object_keys(p) k
$$;

insert into ids select 'board', (pg_temp.mcp('mia', 'create_board',
  jsonb_build_object('name', 'Lean board', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'l1', (pg_temp.mcp('mia', 'create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'First lean'))->>'list_id')::uuid;
insert into ids select 'l2', (pg_temp.mcp('mia', 'create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Second lean'))->>'list_id')::uuid;

create temp table made (k text primary key, id uuid, number int) on commit drop;
grant select, insert on made to service_role, authenticated;
do $$
declare
  r jsonb;
  c record;
begin
  for c in select * from (values
    ('a', 'l1'), ('b', 'l1'), ('done', 'l1'), ('c', 'l2'), ('d', 'l2')) t(k, l)
  loop
    r := pg_temp.mcp('mia', 'create_card', jsonb_build_object(
      'list_id', pg_temp.id(c.l), 'title', 'zqlean ' || c.k, 'description', 'long text ' || c.k));
    insert into made values (c.k, (r->>'card_id')::uuid, (r->>'number')::int);
  end loop;
end $$;
create function pg_temp.card(p text) returns uuid language sql as $$ select id from made where k = p $$;
create function pg_temp.num(p text) returns int language sql as $$ select number from made where k = p $$;
select pg_temp.mcp('mia', 'resolve_card', jsonb_build_object('card_id', pg_temp.card('done'))) is not null as resolved \gset

select ok((select bool_and(number is not null) from made), 'create_card says the new card''s number');

-- ── get_cards ───────────────────────────────────────────────────────────
create function pg_temp.board_cards(p jsonb default '{}') returns jsonb language sql as $$
  select pg_temp.mcp('mia', 'get_cards', jsonb_build_object('board_id', pg_temp.id('board')) || p)
$$;
select is(pg_temp.numbers(pg_temp.board_cards()),
          array[pg_temp.num('a'), pg_temp.num('b'), pg_temp.num('c'), pg_temp.num('d')],
          'a whole board: the open cards, list by list');
select is(pg_temp.numbers(pg_temp.board_cards('{"status":"resolved"}')), array[pg_temp.num('done')], 'status resolved: only those');
select is(cardinality(pg_temp.numbers(pg_temp.board_cards('{"status":"all"}'))), 5, 'status all: both');
select is(pg_temp.numbers(pg_temp.mcp('mia', 'get_cards', jsonb_build_object('list_id', pg_temp.id('l1')))),
          array[pg_temp.num('a'), pg_temp.num('b')], 'one list: its open cards');
select is(pg_temp.keys(pg_temp.board_cards()->'items'->0),
          array['assignees','claim','comments','id','last_comment','last_comment_at','links','list','list_id','needs_you','number','open_questions','position','priority','resolved_at','status_line','tags','title','updated_at'],
          'a list row is the brief, nothing else');
select is(pg_temp.board_cards('{"include_description":true}')->'items'->0->>'description', 'long text a',
          'the description comes when asked for');
select is(pg_temp.board_cards()->'items'->2->>'list', 'Second lean', 'the brief names the list');

-- Page by page, the board reads the same as in one go.
create function pg_temp.walk(p_arg jsonb) returns int[] language plpgsql as $$
declare
  r jsonb;
  v_cur text;
  v_out int[] := '{}';
begin
  for i in 1..10 loop
    r := pg_temp.mcp('mia', 'get_cards', p_arg || case when v_cur is null then '{}'::jsonb else jsonb_build_object('cursor', v_cur) end);
    v_out := v_out || pg_temp.numbers(r);
    v_cur := r->>'next_cursor';
    exit when v_cur is null;
  end loop;
  return v_out;
end $$;
select is(pg_temp.walk(jsonb_build_object('board_id', pg_temp.id('board'), 'limit', 1, 'status', 'all')),
          pg_temp.numbers(pg_temp.board_cards('{"status":"all"}')), 'paging a board neither skips nor repeats');
select is(pg_temp.numbers(pg_temp.mcp('mia', 'get_cards', jsonb_build_object('list_id', pg_temp.id('l1'),
            'cursor', (select position::text || '|' || id::text from public.cards where id = pg_temp.card('b'))))),
          array[pg_temp.num('b')], 'a cursor issued before this change still continues its list');

select throws_ok($$select pg_temp.board_cards('{"status":"closed"}')$$, 'P0001', 'ORB_VALIDATION', 'an unknown status is refused');
select throws_ok($$select pg_temp.board_cards('{"cursor":"nope"}')$$, 'P0001', 'ORB_VALIDATION', 'a malformed cursor is refused');
select throws_ok($$select pg_temp.mcp('mia', 'get_cards')$$, 'P0001', 'ORB_VALIDATION', 'neither list nor board is refused');
select throws_ok($$select pg_temp.mcp('mia', 'get_cards', jsonb_build_object('board_id', pg_temp.id('board'), 'list_id', pg_temp.id('l1')))$$,
                 'P0001', 'ORB_VALIDATION', 'both at once is refused');
select throws_ok($$select pg_temp.mcp('otto', 'get_cards', jsonb_build_object('board_id', pg_temp.id('board')))$$,
                 'P0001', 'ORB_NOT_FOUND', 'an outsider: the board does not exist');

-- ── get_card ────────────────────────────────────────────────────────────
select is(pg_temp.mcp('mia', 'get_card', jsonb_build_object('card_id', pg_temp.card('a')))->>'description', 'long text a', 'get_card: the whole card');
select is((pg_temp.mcp('mia', 'get_card', jsonb_build_object('board_id', pg_temp.id('board'), 'number', pg_temp.num('done')))->>'id')::uuid,
          pg_temp.card('done'), 'get_card: by board and number, resolved or not');
select throws_ok($$select pg_temp.mcp('otto', 'get_card', jsonb_build_object('card_id', pg_temp.card('a')))$$,
                 'P0001', 'ORB_NOT_FOUND', 'get_card: an outsider sees no such card');
select throws_ok($$select pg_temp.mcp('mia', 'get_card')$$, 'P0001', 'ORB_VALIDATION', 'get_card: which card?');
select is((pg_temp.mcp('mia', 'get_card', jsonb_build_object('card_id', pg_temp.card('a')),
             jsonb_build_object(pg_temp.id('ws')::text, '["get_cards"]'::jsonb))->>'number')::int,
          pg_temp.num('a'), 'get_card: a connection that may read cards may read one');
select throws_ok($$select pg_temp.mcp('mia', 'get_card', jsonb_build_object('card_id', pg_temp.card('a')),
                     jsonb_build_object(pg_temp.id('ws')::text, '["get_board"]'::jsonb))$$,
                 'P0001', 'ORB_OUT_OF_SCOPE', 'get_card: a connection that may not read cards is refused');

-- ── get_board ───────────────────────────────────────────────────────────
select is((select (l->>'open_cards')::int from jsonb_array_elements(
             pg_temp.mcp('mia', 'get_board', jsonb_build_object('board_id', pg_temp.id('board')))->'lists') l
           where l->>'name' = 'First lean'), 2, 'get_board counts open cards per list');

-- ── search ──────────────────────────────────────────────────────────────
create function pg_temp.find(p jsonb) returns int[] language sql as $$
  select array(select unnest(pg_temp.numbers(pg_temp.mcp('mia', 'search', '{"type":"card","query":"zqlean"}'::jsonb || p))) order by 1)
$$;
select is(pg_temp.find('{}'), array[pg_temp.num('a'), pg_temp.num('b'), pg_temp.num('c'), pg_temp.num('d')], 'search: open cards');
select is(pg_temp.find('{"status":"resolved"}'), array[pg_temp.num('done')], 'search: resolved ones when asked');
select ok(pg_temp.num('done') = any(pg_temp.find(jsonb_build_object('query', '#' || pg_temp.num('done')))),
          'search: a card number finds its card, resolved or not');

reset role;
insert into ids select 'mia_person', public.person_of(pg_temp.id('ws'), pg_temp.id('mia'));
insert into ids values ('group', '5eed0000-0000-4000-8abc-000000000054');
insert into public.teams (id, workspace_id, name, kind) values (pg_temp.id('group'), pg_temp.id('ws'), 'Lean group', 'group');
insert into public.team_members (team_id, user_id, role) values (pg_temp.id('group'), pg_temp.id('mia'), 'member');
insert into public.card_assignees (card_id, team_id) values
  (pg_temp.card('a'), pg_temp.id('mia_person')), (pg_temp.card('c'), pg_temp.id('group'));

select is(pg_temp.find('{"assignee":"me"}'), array[pg_temp.num('a'), pg_temp.num('c')], 'search: me is mine and my groups''');
select is(pg_temp.find(jsonb_build_object('assignee', pg_temp.id('group'))), array[pg_temp.num('c')], 'search: a group is that group''s');
select throws_ok($$select pg_temp.find('{"assignee":"Mia"}')$$, 'P0001', 'ORB_VALIDATION', 'search: a name is not an assignee');
select is(pg_temp.mcp('mia', 'get_card', jsonb_build_object('card_id', pg_temp.card('c')))->'assignees'->0->>'name', 'Lean group', 'get_card names its assignees');

-- ── comments and chat ───────────────────────────────────────────────────
select pg_temp.mcp('mia', 'add_comment', jsonb_build_object('card_id', pg_temp.card('a'), 'body', b)) is not null as said
from (values ('one'), ('two'), (repeat('x', 500) || ' zqneedle ' || repeat('y', 500))) t(b) \g /dev/null
create function pg_temp.comments(p jsonb) returns jsonb language sql as $$
  select pg_temp.mcp('mia', 'list_comments', jsonb_build_object('card_id', pg_temp.card('a')) || p)
$$;
select is(pg_temp.comments('{"limit":1}')->'items'->0->>'body', 'one', 'comments: oldest first by default');
select is(pg_temp.comments(jsonb_build_object('order', 'newest', 'limit', 1,
            'cursor', pg_temp.comments('{"order":"newest","limit":1}')->>'next_cursor'))->'items'->0->>'body',
          'two', 'comments: newest first pages backwards');
select is(pg_temp.comments('{}')->'items'->0->>'author_name', (select name from public.teams where id = pg_temp.id('mia_person')), 'comments name their author');
select throws_ok($$select pg_temp.comments('{"order":"up"}')$$, 'P0001', 'ORB_VALIDATION', 'comments: an unknown order is refused');
select ok((select length(i->>'body') < 310 and i->>'body' like '%zqneedle%'
           from jsonb_array_elements(pg_temp.mcp('mia', 'search', '{"type":"comment","query":"zqneedle"}')->'items') i),
          'search: a long text is cut to the part that matched');

select * from finish();
rollback;
