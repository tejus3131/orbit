-- 0092's denormalized workspace_id columns (card #126): the realtime
-- bindings filter on them, so the value must always match the parent.
-- Runs as postgres (like 04), against supabase/seed.sql; rolls back.
--
-- Each table is checked three ways: the backfill left no seeded row
-- NULL, a fresh INSERT (the trigger's path — app and MCP inserts never
-- set the column) lands scoped, and no row anywhere disagrees with its
-- parent. Otto (a seeded profile) is on none of these rows in the seed,
-- so the probes are unique to this run and roll back with it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

-- ── the backfill held ────────────────────────────────────────────────────
-- Rows on boards without a workspace legitimately stay NULL — the seed
-- has none, and boards_insert_member has required a workspace since
-- 0004, so nothing creates them anymore.
select is((select count(*)::int from public.team_members  where workspace_id is null), 0,
          'seed team_members are backfilled with their team''s workspace');
select is((select count(*)::int from public.board_access  where workspace_id is null), 0,
          'seed board_access rows are backfilled with their board''s workspace');
select is((select count(*)::int from public.board_team_access where workspace_id is null), 0,
          'seed board_team_access rows are backfilled with their board''s workspace');
select is((select count(*)::int from public.board_messages where workspace_id is null), 0,
          'seed board_messages are backfilled with their board''s workspace');
select is((select count(*)::int from public.card_comments  where workspace_id is null), 0,
          'seed card_comments are backfilled with their card''s workspace');

-- ── the INSERT triggers denormalize new rows ──────────────────────────────
insert into public.team_members (team_id, user_id, role)
select t.id, '5eed0000-0000-4000-8000-000000000005'::uuid, 'member'
  from public.teams t
 where t.workspace_id is not null
 limit 1;
select is((select count(*)::int from public.team_members tm
           join public.teams t on t.id = tm.team_id
           where tm.user_id = '5eed0000-0000-4000-8000-000000000005'::uuid
             and tm.workspace_id is not distinct from t.workspace_id), 1,
          'a new team_members row carries its team''s workspace');

insert into public.board_access (board_id, user_id, access)
select b.id, '5eed0000-0000-4000-8000-000000000005'::uuid, 'view'
  from public.boards b
 where b.workspace_id is not null
 limit 1;
select is((select count(*)::int from public.board_access ba
           join public.boards b on b.id = ba.board_id
           where ba.user_id = '5eed0000-0000-4000-8000-000000000005'::uuid
             and ba.workspace_id is not distinct from b.workspace_id), 1,
          'a new board_access row carries its board''s workspace');

insert into public.board_team_access (board_id, team_id, access)
select b.id, t.id, 'view'
  from public.boards b
  join public.teams t on t.workspace_id = b.workspace_id
 where b.workspace_id is not null
   and not exists (
     select 1 from public.board_team_access x
     where x.board_id = b.id and x.team_id = t.id)
 limit 1;
select is((select count(*)::int from public.board_team_access bta
           join public.boards b on b.id = bta.board_id
           where bta.workspace_id is distinct from b.workspace_id), 0,
          'board_team_access rows (seed and probe) match their board''s workspace');

insert into public.board_messages (board_id, user_id, body, seq)
select b.id, b.owner_id, 'pgtap scope probe message', 9999
  from public.boards b
 where b.workspace_id is not null
 limit 1;
select is((select count(*)::int from public.board_messages m
           join public.boards b on b.id = m.board_id
           where m.body = 'pgtap scope probe message'
             and m.workspace_id is not distinct from b.workspace_id), 1,
          'a new board_messages row carries its board''s workspace');

insert into public.card_comments (card_id, user_id, body, seq)
select k.id, k.created_by, 'pgtap scope probe comment', 9999
  from public.cards k
  join public.boards b on b.id = k.board_id
 where b.workspace_id is not null
 limit 1;
select is((select count(*)::int from public.card_comments c
           join public.cards k on k.id = c.card_id
           join public.boards b on b.id = k.board_id
           where c.body = 'pgtap scope probe comment'
             and c.workspace_id is not distinct from b.workspace_id), 1,
          'a new card_comments row carries its card''s board''s workspace');

-- ── no row anywhere disagrees with its parent ─────────────────────────────
select is((select count(*)::int from public.team_members tm
           join public.teams t on t.id = tm.team_id
           where tm.workspace_id is distinct from t.workspace_id), 0,
          'team_members.workspace_id matches teams.workspace_id');
select is((select count(*)::int from public.board_access ba
           join public.boards b on b.id = ba.board_id
           where ba.workspace_id is distinct from b.workspace_id), 0,
          'board_access.workspace_id matches boards.workspace_id');
select is((select count(*)::int from public.board_messages m
           join public.boards b on b.id = m.board_id
           where m.workspace_id is distinct from b.workspace_id), 0,
          'board_messages.workspace_id matches boards.workspace_id');
select is((select count(*)::int from public.card_comments c
           join public.cards k on k.id = c.card_id
           join public.boards b on b.id = k.board_id
           where c.workspace_id is distinct from b.workspace_id), 0,
          'card_comments.workspace_id matches the card''s board''s workspace');

select * from finish();
rollback;
