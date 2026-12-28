-- 0166: a claim holds against other agents, never against people; retries and
-- stale edits by agents are caught. ADR-0039.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
grant select, insert on ids to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
insert into public.api_tokens (user_id, name, token_hash)
values (pg_temp.id('mia'), 'A', 'safety-a'), (pg_temp.id('mia'), 'B', 'safety-b');
insert into ids select 'A', id from public.api_tokens where token_hash = 'safety-a';
insert into ids select 'B', id from public.api_tokens where token_hash = 'safety-b';
create function pg_temp.via(p_who text, p_op text, p_arg jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg, null, null, pg_temp.id(p_who)) into r;
  reset role;
  return r->'data';
end $$;
create function pg_temp.card(p text default 'c') returns jsonb language sql as $$ select jsonb_build_object('card_id', pg_temp.id(p)) $$;
create function pg_temp.tok(p text) returns jsonb language sql as $$ select jsonb_build_object('claim_token', pg_temp.id(p)) $$;

insert into ids select 'board', (pg_temp.via('A', 'create_board',
  jsonb_build_object('name', 'Safety', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'todo', (pg_temp.via('A', 'create_list', jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Todo'))->>'list_id')::uuid;
insert into ids select 'done', (pg_temp.via('A', 'create_list', jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Done'))->>'list_id')::uuid;

-- ── a retry makes no second card or comment ─────────────────────────────
insert into ids values ('op', gen_random_uuid()), ('op2', gen_random_uuid());
create function pg_temp.make() returns uuid language sql as $$
  select (pg_temp.via('A', 'create_card', jsonb_build_object('list_id', pg_temp.id('todo'), 'title', 'c', 'client_op', pg_temp.id('op')))->>'card_id')::uuid $$;
insert into ids select 'c', pg_temp.make();
select is(pg_temp.make(), pg_temp.id('c'), 'the same client_op gives the first card');
select is((select count(*)::int from public.cards where board_id = pg_temp.id('board')), 1, 'and there is one');
create function pg_temp.say() returns text language sql as $$
  select pg_temp.via('A', 'add_comment', pg_temp.card() || jsonb_build_object('body', 'hi', 'client_op', pg_temp.id('op2')))->>'comment_id' $$;
select is(pg_temp.say(), pg_temp.say(), 'nor a second comment');

-- ── a claim that passed on ──────────────────────────────────────────────
insert into ids select 't1', (pg_temp.via('A', 'claim_card', pg_temp.card() || '{"ttl_seconds":600,"label":"run 1"}')->>'claim_token')::uuid;
select lives_ok($$select pg_temp.via('A', 'update_card', pg_temp.card() || pg_temp.tok('t1') || '{"title":"by 1"}')$$, 'the holder changes the card');
select lives_ok($$select pg_temp.via('A', 'update_card', pg_temp.card() || '{"title":"no token"}')$$, 'its connection may, without a token');
select throws_ok($$select pg_temp.via('B', 'update_card', pg_temp.card() || '{"title":"by B"}')$$, 'P0001', 'ORB_CONFLICT', 'another connection may not');
select throws_ok($$select pg_temp.via('B', 'resolve_card', pg_temp.card())$$, 'P0001', 'ORB_CONFLICT', 'nor resolve it');
select lives_ok($$select pg_temp.via('B', 'add_comment', pg_temp.card() || '{"body":"for you"}')$$, 'but it may comment');

update public.cards set claim = claim || '{"expires_at":"2020-01-01T00:00:00Z"}' where id = pg_temp.id('c');
select lives_ok($$select pg_temp.via('A', 'update_card', pg_temp.card() || pg_temp.tok('t1') || '{"title":"late"}')$$, 'a claim that ran out still counts for its holder');
insert into ids select 't2', (pg_temp.via('A', 'claim_card', pg_temp.card() || '{"ttl_seconds":600,"label":"run 2"}')->>'claim_token')::uuid;
select throws_ok($$select pg_temp.via('A', 'update_card', pg_temp.card() || pg_temp.tok('t1') || '{"title":"stale"}')$$, 'P0001', 'ORB_CONFLICT', 'until another run takes the card');
select throws_ok($$select pg_temp.via('A', 'move_card', pg_temp.card() || pg_temp.tok('t1') || jsonb_build_object('list_id', pg_temp.id('done')))$$, 'P0001', 'ORB_CONFLICT', 'no move');
select throws_ok($$select pg_temp.via('A', 'resolve_card', pg_temp.card() || pg_temp.tok('t1'))$$, 'P0001', 'ORB_CONFLICT', 'no resolve');
select throws_ok($$select pg_temp.via('A', 'set_card_status', pg_temp.card() || pg_temp.tok('t1') || '{"line":"stale"}')$$, 'P0001', 'ORB_CONFLICT', 'no status line');
select is((select claim->>'label' from public.cards where id = pg_temp.id('c')), 'run 2', 'and the new claim stands');
select is((select title from public.cards where id = pg_temp.id('c')), 'late', 'as does the card');

-- What a connection may not do says so, not who holds the card.
select throws_ok(format($$select public.mcp_exec(%L, 'update_card', %L, array[gen_random_uuid()], '{}', %L)$$,
  pg_temp.id('mia'), pg_temp.card() || '{"title":"x"}', pg_temp.id('B')), 'P0001', 'ORB_OUT_OF_SCOPE', 'out of scope comes first');
reset role;

-- ── people ──────────────────────────────────────────────────────────────
select set_config('orbit.agent', '', true), set_config('orbit.connection', '', true),
       set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.id('mia'), 'role', 'authenticated')::text, true);
set local role authenticated;
select lives_ok($$select public.mcp_update_card(pg_temp.id('mia'), pg_temp.card() || '{"title":"by a person"}')$$, 'a person changes a claimed card');
reset role;

-- ── what the agent read is no longer there ──────────────────────────────
select throws_ok($$select pg_temp.via('A', 'update_card', pg_temp.card() || pg_temp.tok('t2') || '{"title":"mine","expected":{"title":"late"}}')$$, 'P0001', 'ORB_CONFLICT', 'a stale edit is refused');
select lives_ok($$select pg_temp.via('A', 'update_card', pg_temp.card() || pg_temp.tok('t2') || '{"title":"mine","expected":{"title":"by a person"}}')$$, 'a fresh one is not');
select throws_ok($$select pg_temp.via('A', 'move_card', pg_temp.card() || pg_temp.tok('t2') || jsonb_build_object('list_id', pg_temp.id('done'), 'expected', jsonb_build_object('list_id', gen_random_uuid())))$$, 'P0001', 'ORB_CONFLICT', 'nor a stale move');
select lives_ok($$select pg_temp.via('A', 'move_card', pg_temp.card() || pg_temp.tok('t2') || jsonb_build_object('list_id', pg_temp.id('done'), 'expected', jsonb_build_object('list_id', pg_temp.id('todo'))))$$, 'a fresh one moves');

-- ── the end ─────────────────────────────────────────────────────────────
select lives_ok($$select pg_temp.via('A', 'resolve_card', pg_temp.card() || pg_temp.tok('t2'))$$, 'the holder resolves');
select lives_ok($$select pg_temp.via('A', 'resolve_card', pg_temp.card() || pg_temp.tok('t2'))$$, 'and a retry of it is no conflict');
select is((select resolved_at is not null and claim is null from public.cards where id = pg_temp.id('c')), true, 'resolved, and free');

select * from finish();
rollback;
