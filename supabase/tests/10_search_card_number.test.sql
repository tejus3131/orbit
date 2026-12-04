-- Card #237: search finds a card by its number. A bare integer or #N is
-- a card-number lookup — exact number matches first, then the usual
-- text matches — identically on the MCP op (0096) and, in the same
-- predicate shape, on the web query (searchCards, src/lib/boards.ts).
-- Card numbers are unique per workspace (0023), so the same #N can
-- exist in several workspaces: every card the caller can see is
-- returned, labelled with the board name. RLS stays the only gate on
-- both surfaces. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

-- Seed ids (see supabase/seed.sql). Workspace A numbers its cards
-- 1..213 in creation order (Roadmap 1-200, Platform 201-206, Private
-- 207-210, Announcements 211-213); workspace B (Beta board) 1..5. So
-- #4 exists in BOTH workspaces (Roadmap, Beta board) — Mia is a member
-- of both — while #6 only exists in A (Roadmap: workspace B stops at
-- #5). Vic (viewer) sees Roadmap and Announcements only; Otto has no
-- membership anywhere.
create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('member',   '5eed0000-0000-4000-8000-000000000003'),
  ('viewer',   '5eed0000-0000-4000-8000-000000000004'),
  ('outsider', '5eed0000-0000-4000-8000-000000000005');
grant select on ids to service_role, authenticated;

-- mcp_exec the way the edge function calls it: service_role wraps the
-- role flip (mcp_exec restores its own role afterwards), unrestricted
-- scope — RLS is the only gate, exactly the web posture.
create function pg_temp.mcp(p_user text, p_op text, p_arg jsonb default '{}') returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec((select v from ids where k = p_user), p_op, p_arg) into r;
  set local role service_role;
  return r;
end $$;
grant execute on function pg_temp.mcp(text, text, jsonb) to service_role, authenticated;

create function pg_temp.items(p jsonb) returns jsonb language sql as $$
  select coalesce(p->'data'->'items', '[]'::jsonb)
$$;
grant execute on function pg_temp.items(jsonb) to service_role, authenticated;

-- Board names of the card items whose number is p_n — the places a
-- number can match, each labelled with its board.
create function pg_temp.number_boards(p jsonb, p_n int) returns text[] language sql as $$
  select coalesce(array_agg(i->>'board_name' order by i->>'board_name'), '{}')
  from jsonb_array_elements(pg_temp.items(p)) i
  where (i->>'type') = 'card' and (i->>'number')::int = p_n
$$;
grant execute on function pg_temp.number_boards(jsonb, int) to service_role, authenticated;

-- True when every exact-number item precedes every other item: the
-- number block ranks first, text matches follow.
create function pg_temp.number_first(p jsonb, p_n int) returns boolean language sql as $$
  select coalesce(
    (select max(o) from jsonb_array_elements(pg_temp.items(p)) with ordinality as t(i, o)
      where (t.i->>'type') = 'card' and (t.i->>'number')::int = p_n)
    <=
    (select min(o) from jsonb_array_elements(pg_temp.items(p)) with ordinality as t(i, o)
      where (t.i->>'type') is distinct from 'card' or coalesce((t.i->>'number')::int, -1) <> p_n),
  true)
$$;
grant execute on function pg_temp.number_first(jsonb, int) to service_role, authenticated;

-- ── the number lookup, MCP side (Mia, unrestricted) ─────────────────────
select is(
  pg_temp.number_boards(pg_temp.mcp('member', 'search', '{"query":"#4","type":"card","limit":50}'), 4),
  array['Beta board', 'Roadmap'],
  '#4 finds card 4 in every workspace Mia can see — workspace A on Roadmap, workspace B on the Beta board — labelled with the board name');
select is(
  (pg_temp.items(pg_temp.mcp('member', 'search', '{"query":"#4","type":"card","limit":50}')) -> 0 ->> 'number')::int,
  4,
  'the exact number match ranks first');
select ok(
  pg_temp.number_first(pg_temp.mcp('member', 'search', '{"query":"#4","type":"card","limit":50}'), 4),
  'every #4 card precedes every text match');
select ok(
  exists (
    select 1 from jsonb_array_elements(pg_temp.items(pg_temp.mcp('member', 'search', '{"query":"#4","type":"card","limit":50}'))) i
    where (i->>'type') = 'card' and coalesce((i->>'number')::int, 0) <> 4
  ),
  'a card whose title contains 4 still appears below the number matches');
select is(
  pg_temp.items(pg_temp.mcp('member', 'search', '{"query":"#4","type":"card","limit":50}')),
  pg_temp.items(pg_temp.mcp('member', 'search', '{"query":"4","type":"card","limit":50}')),
  'MCP parity: #4 and 4 return the same items');
select ok(
  not exists (
    select 1 from jsonb_array_elements(pg_temp.items(pg_temp.mcp('member', 'search', '{"query":"#4","type":"card","limit":50}'))) i
    where i ? 'num_rank'
  ),
  'the rank is ordering only — the item payload keeps its shape');

-- The rank must not depend on id luck: Roadmap #6 sorts below every
-- 1xx text match by id, so only the rank order puts it first.
select is(
  pg_temp.number_boards(pg_temp.mcp('member', 'search', '{"query":"6","type":"card","limit":50}'), 6),
  array['Roadmap'],
  '6 finds the one card number 6 (workspace B stops at #5)');
select ok(
  pg_temp.number_first(pg_temp.mcp('member', 'search', '{"query":"6","type":"card","limit":50}'), 6),
  'the number block ranks first even when its id sorts low');

-- ── pagination across the rank boundary ────────────────────────────────
-- limit 3 vs one #6 card: page 1 is the number match plus two text
-- matches; the cursor carries the rank, so page 2 is pure text — the
-- number block never repeats and never leaks into later pages.
-- (Two inserts, not one VALUES list: page 2's cursor is read from the
-- row page 1's call just wrote.)
create temp table pg6 (n int, r jsonb) on commit drop;
insert into pg6 values
  (1, pg_temp.mcp('member', 'search', '{"query":"6","type":"card","limit":3}'));
insert into pg6 values
  (2, pg_temp.mcp('member', 'search', jsonb_build_object('query', '6', 'type', 'card', 'limit', 3,
    'cursor', (select r->'data'->>'next_cursor' from pg6 where n = 1))));
select is(
  pg_temp.number_boards((select r from pg6 where n = 1), 6),
  array['Roadmap'],
  'page 1 leads with the #6 card (rank 0)');
select is(
  (select count(*)::int from jsonb_array_elements(pg_temp.items((select r from pg6 where n = 1))) i
   where coalesce((i->>'number')::int, 0) <> 6),
  2,
  'page 1 fills up with text matches after the number block');
select is(
  pg_temp.number_boards((select r from pg6 where n = 2), 6),
  '{}'::text[],
  'page 2 has no #6 card left — the cursor knows the rank');
select is(
  jsonb_array_length(pg_temp.items((select r from pg6 where n = 2))),
  3,
  'page 2 keeps paging the text matches normally');

-- A cursor with an unknown rank segment is rejected, not guessed.
-- The catalogue (0097): the handle is the message, the human text
-- ('malformed cursor') rides in the DETAIL json.
select throws_ok(
  'select pg_temp.mcp(''member'', ''search'', ''{"query":"6","cursor":"2026-01-01 00:00:00+00|5eed0000-0000-4000-8000-000000000006|x"}'')',
  'ORB_VALIDATION',
  'a cursor with a bad rank segment is malformed');

-- ── RLS: cards on boards the caller can't see never appear ─────────────
select is(
  pg_temp.number_boards(pg_temp.mcp('viewer', 'search', '{"query":"#4","type":"card","limit":50}'), 4),
  array['Roadmap'],
  'Vic (view on Roadmap + Announcements only): #4 is workspace A''s Roadmap card — never the Beta board one');
select ok(
  not exists (
    select 1 from jsonb_array_elements(pg_temp.items(pg_temp.mcp('viewer', 'search', '{"query":"#4","type":"card","limit":50}'))) i
    where i->>'board_name' in ('Platform', 'Private', 'Beta board')
  ),
  'number matches never surface boards the caller cannot see');
select is(
  jsonb_array_length(pg_temp.items(pg_temp.mcp('outsider', 'search', '{"query":"#4","type":"card","limit":50}'))),
  0,
  'Otto (no membership anywhere) finds nothing');

-- ── the web query, same predicate, under RLS ────────────────────────────
-- searchCards sends number.eq.4,title.ilike.%4%,description.ilike.%4%
-- with the user's JWT and labels hits through boards!inner; this is
-- that predicate as Vic (the only role change: jwt claims).
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', (select v from ids where k = 'viewer'), 'role', 'authenticated')::text, true);
select is(
  (select count(*)::int from public.cards c
   where c.number = 4 or c.title ilike '%4%' or c.description ilike '%4%'),
  38,
  'web shape: the number-or-text predicate returns Vic''s visible digit-4 cards only (the 38 Roadmap ones)');
select is(
  (select array_agg(distinct b.name order by b.name) from public.cards c
   join public.boards b on b.id = c.board_id
   where c.number = 4),
  array['Roadmap'],
  'web shape: #4 as Vic is the Roadmap card — never Platform, Private or the Beta board');
reset role;

select finish();
rollback;
