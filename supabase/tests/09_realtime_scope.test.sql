-- 0095's denormalized scope columns (card #126): every realtime binding
-- filters on them, so the value must always match the parent — on
-- INSERT (the trigger's path; app and MCP inserts never set the
-- column), on UPDATE (recompute — a writer cannot point a row at
-- another scope, or null it), and on the card's own scope key
-- (cards.board_id is immutable once set, so children can never go
-- stale; boards'/teams' workspace_id guards are 0092's, card #239 —
-- see 06_workspace_guard.test.sql).
--
-- Runs as postgres (like 04) against supabase/seed.sql; the probes a
-- real role could issue borrow 02_rls's JWT-claims pattern and always
-- reset. Rolls back. Otto (a seeded profile) is on none of these rows
-- in the seed, so the postgres-run inserts are unique to this run.
--
-- The backfill is deliberately NOT asserted here: `supabase db reset`
-- applies migrations BEFORE seed.sql, so the seeded rows go through
-- the INSERT triggers and never see the backfill — the assertions
-- below claim exactly that, nothing more. The backfill's own proof
-- (0095 applying to a populated pre-0095 database: zero NULLs, zero
-- mismatches after the deploy rehearsal) is recorded in the PR's
-- migration notes.
begin;
create extension if not exists pgtap with schema extensions;

select plan(46);

-- Chat and comments as two lists, to keep the assertions readable.
create temp view board_messages with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is null;
create temp view card_comments with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is not null;
grant select, update, delete on board_messages, card_comments to anon, authenticated;

-- A stored message, as the seed writes one (no notifications or events).
create function pg_temp.say(p_scope text, p_id uuid, p_account uuid, p_body text)
returns uuid language sql as $say$
  insert into public.messages (channel_id, author, body, seq)
  select c.id, p_account, p_body, public.next_message_seq(c.id)
  from public.channels c
  where c.kind = p_scope
    and case p_scope when 'board' then c.board_id else c.card_id end = p_id
  returning id
$say$;

-- Row-count helper (02_rls's pattern): an UPDATE that silently matches
-- no row must not pass as a probe, so every recompute assertion is
-- preceded by a matched-rows check.
create function pg_temp.affected(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.affected(text) to authenticated;

-- ── the INSERT triggers scoped the seed ──────────────────────────────────
-- (db reset applies migrations BEFORE the seed, so these rows went
-- through the INSERT triggers — not the backfill.)
select is((select count(*)::int from public.team_members  where workspace_id is null), 0,
          'the INSERT trigger scoped every seeded team_members row');
select is((select count(*)::int from public.board_access  where workspace_id is null), 0,
          'the INSERT trigger scoped every seeded board_access row');
select is((select count(*)::int from public.board_access where workspace_id is null), 0,
          'the INSERT trigger scoped every seeded board_team_access row');
select is((select count(*)::int from pg_temp.board_messages where workspace_id is null), 0,
          'the INSERT trigger scoped every seeded board_messages row');
select is((select count(*)::int from pg_temp.card_comments  where workspace_id is null), 0,
          'the INSERT trigger scoped every seeded card_comments workspace');
select is((select count(*)::int from public.card_assignees where board_id is null), 0,
          'the INSERT trigger scoped every seeded card_assignees row');
select is((select count(*)::int from public.card_tags      where board_id is null), 0,
          'the INSERT trigger scoped every seeded card_tags row');
select is((select count(*)::int from pg_temp.card_comments   where board_id is null), 0,
          'the INSERT trigger scoped every seeded card_comments board');
select is((select count(*)::int from public.card_counters  where board_id is null), 0,
          'the INSERT trigger scoped every seeded card_counters row');

-- ── a fresh INSERT lands scoped (the trigger's path) ──────────────────────
insert into public.team_members (team_id, user_id, role)
select t.id, '5eed0000-0000-4000-8000-000000000005'::uuid, 'member'
  from public.teams t
 where t.workspace_id is not null and t.kind = 'group'
 limit 1;
select is((select count(*)::int from public.team_members tm
           join public.teams t on t.id = tm.team_id
          where tm.user_id = '5eed0000-0000-4000-8000-000000000005'::uuid
            and t.kind = 'group'
            and tm.workspace_id is not distinct from t.workspace_id), 1,
          'a new team_members row carries its team''s workspace');

insert into public.board_access (board_id, team_id, access)
select '5eed0000-0000-4000-8003-000000000002',
       public.person_of('5eed0000-0000-4000-8001-00000000000a',
                        '5eed0000-0000-4000-8000-000000000004'), 'view';
select is((select count(*)::int from public.board_person_grants ba
           join public.boards b on b.id = ba.board_id
          where ba.user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
            and ba.board_id = '5eed0000-0000-4000-8003-000000000002'
            and ba.workspace_id is not distinct from b.workspace_id), 1,
          'a new board_access row carries its board''s workspace');

insert into public.board_access (board_id, team_id, access)
select b.id, t.id, 'view'
  from public.boards b
  join public.teams t on t.workspace_id = b.workspace_id and t.kind = 'group'
 where b.workspace_id is not null
   and not exists (
     select 1 from public.board_access x
     where x.board_id = b.id and x.team_id = t.id)
 limit 1;
select is((select count(*)::int from public.board_access bta
           join public.boards b on b.id = bta.board_id
          where bta.workspace_id is distinct from b.workspace_id), 0,
          'board_team_access rows (seed and probe) match their board''s workspace');

select pg_temp.say('board', b.id, public.account_of(b.created_by), 'pgtap scope probe message')
  from public.boards b
 where b.workspace_id is not null
 limit 1;
select is((select count(*)::int from pg_temp.board_messages m
           join public.boards b on b.id = m.board_id
          where m.body = 'pgtap scope probe message'
            and m.workspace_id is not distinct from b.workspace_id), 1,
          'a new board_messages row carries its board''s workspace');

select pg_temp.say('card', k.id, public.account_of(k.created_by), 'pgtap scope probe comment')
  from public.cards k
  join public.boards b on b.id = k.board_id
 where b.workspace_id is not null
 limit 1;
select is((select count(*)::int from pg_temp.card_comments c
           join public.cards k on k.id = c.card_id
           join public.boards b on b.id = k.board_id
          where c.body = 'pgtap scope probe comment'
            and c.workspace_id is not distinct from b.workspace_id), 1,
          'a new card_comments row carries its card''s board''s workspace');
select is((select count(*)::int from pg_temp.card_comments c
           join public.cards k on k.id = c.card_id
          where c.body = 'pgtap scope probe comment'
            and c.board_id is not distinct from k.board_id), 1,
          'a new card_comments row carries its card''s board');

-- The card-side join rows: card_assignees and card_tags have no UPDATE
-- policy at all, so a probe row pinned to a known card (Roadmap's
-- "Seed card 1" — unassigned and untagged in the seed) serves both the
-- INSERT check here and the UPDATE check below.
insert into public.card_assignees (card_id, team_id)
select k.id, public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003')
  from public.cards k
 where k.board_id = '5eed0000-0000-4000-8003-000000000001'
   and k.title = 'Seed card 1';
select is((select ca.board_id from public.card_assignees ca
           join public.cards k on k.id = ca.card_id
          where ca.team_id = public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003')
            and k.title = 'Seed card 1'),
          '5eed0000-0000-4000-8003-000000000001',
          'a fresh card_assignees row carries its card''s board');

insert into public.card_tags (card_id, tag_id)
select k.id, '5eed0000-0000-4000-8006-0000000000a1'::uuid
  from public.cards k
 where k.board_id = '5eed0000-0000-4000-8003-000000000001'
   and k.title = 'Seed card 1'
   and not exists (
     select 1 from public.card_tags x
     where x.card_id = k.id and x.tag_id = '5eed0000-0000-4000-8006-0000000000a1'::uuid);
select is((select ct.board_id from public.card_tags ct
           join public.cards k on k.id = ct.card_id
          where k.board_id = '5eed0000-0000-4000-8003-000000000001'
            and k.title = 'Seed card 1'
            and ct.tag_id = '5eed0000-0000-4000-8006-0000000000a1'::uuid),
          '5eed0000-0000-4000-8003-000000000001',
          'a fresh card_tags row carries its card''s board');

-- card_counters rows are born from the comment maintenance trigger
-- (0074): a probe comment on a comment-less Roadmap card creates one,
-- and the new board trigger must scope it like any hand-written row.
select pg_temp.say('card', k.id, public.account_of(k.created_by), 'pgtap counters probe comment')
  from public.cards k
 where k.id = (select k2.id from public.cards k2
                where k2.board_id = '5eed0000-0000-4000-8003-000000000001'
                  and not exists (select 1 from pg_temp.card_comments c where c.card_id = k2.id)
                limit 1);
select is((select count(*)::int
             from public.card_counters cc
             join public.cards k on k.id = cc.card_id
            where cc.card_id in (select c.card_id from pg_temp.card_comments c
                                 where c.body = 'pgtap counters probe comment')
              and cc.board_id is not distinct from k.board_id), 1,
          'the counters row a fresh comment creates carries its card''s board');

-- ── an UPDATE cannot point a row at another scope (recompute) ─────────────
-- The probes run as the role the policies would really admit — Adam
-- (workspace A's admin: the update arms of the grant and roster
-- policies, and not the board's owner). A message's scope columns are
-- not writable by any client, so those probes run at engine level. Each UPDATE is followed by a
-- matched-rows check, then a value check, so a probe that silently
-- matched nothing cannot pass.
select set_config('request.jwt.claims',
  json_build_object('sub', '5eed0000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
set role authenticated;
select is(pg_temp.affected(
  $q$update public.board_access set workspace_id = null
      where board_id = '5eed0000-0000-4000-8003-000000000001'
        and team_id in (select t.id from public.teams t where t.kind = 'person' and t.account_id = '5eed0000-0000-4000-8000-000000000003')$q$),
  1, 'the admin''s board_access null-scope probe matched one row');
select is(pg_temp.affected(
  $q$update public.board_access set workspace_id = null
      where board_id = '5eed0000-0000-4000-8003-000000000002'
        and team_id in (select t.id from public.teams t where t.kind = 'group')$q$),
  1, 'the admin''s board_team_access null-scope probe matched one row');
select is(pg_temp.affected(
  $q$update public.team_members set workspace_id = null
      where team_id = '5eed0000-0000-4000-8002-000000000001'
        and user_id = '5eed0000-0000-4000-8000-000000000002'$q$),
  1, 'the admin''s own team_members null-scope probe matched one row');
reset role;
select is((select ba.workspace_id from public.board_person_grants ba
          where ba.board_id = '5eed0000-0000-4000-8003-000000000001'
            and ba.user_id   = '5eed0000-0000-4000-8000-000000000003'),
          '5eed0000-0000-4000-8001-00000000000a',
          'nulling board_access.workspace_id does not stick (recomputed)');
select is((select bta.workspace_id from public.board_access bta
          where bta.board_id = '5eed0000-0000-4000-8003-000000000002'
            and bta.team_id in (select t.id from public.teams t where t.kind = 'group')),
          '5eed0000-0000-4000-8001-00000000000a',
          'nulling board_team_access.workspace_id does not stick (recomputed)');
select is((select tm.workspace_id from public.team_members tm
          where tm.team_id = '5eed0000-0000-4000-8002-000000000001'
            and tm.user_id = '5eed0000-0000-4000-8000-000000000002'),
          '5eed0000-0000-4000-8001-00000000000a',
          'nulling team_members.workspace_id does not stick (recomputed)');

select pg_temp.say('board', '5eed0000-0000-4000-8003-000000000001',
  '5eed0000-0000-4000-8000-000000000003', 'pgtap m1 probe message');
select pg_temp.say('card', (select k.id from public.cards k
         where k.board_id = '5eed0000-0000-4000-8003-000000000001' and k.title = 'Seed card 2'),
  '5eed0000-0000-4000-8000-000000000003', 'pgtap m1 probe comment');
select is(pg_temp.affected(
  $q$update pg_temp.board_messages set workspace_id = null
      where body = 'pgtap m1 probe message'$q$),
  1, 'the author''s board_messages null-scope probe matched one row');
select is(pg_temp.affected(
  $q$update pg_temp.card_comments set workspace_id = null
      where body = 'pgtap m1 probe comment'$q$),
  1, 'the author''s card_comments workspace null-scope probe matched one row');
select is(pg_temp.affected(
  $q$update pg_temp.card_comments set board_id = null
      where body = 'pgtap m1 probe comment'$q$),
  1, 'the author''s card_comments board null-scope probe matched one row');
select is((select m.workspace_id from pg_temp.board_messages m
          where m.body = 'pgtap m1 probe message'),
          '5eed0000-0000-4000-8001-00000000000a',
          'nulling board_messages.workspace_id does not stick (recomputed)');
select is((select c.workspace_id from pg_temp.card_comments c
          where c.body = 'pgtap m1 probe comment'),
          '5eed0000-0000-4000-8001-00000000000a',
          'nulling card_comments.workspace_id does not stick (recomputed)');
select is((select c.board_id from pg_temp.card_comments c
          where c.body = 'pgtap m1 probe comment'),
          '5eed0000-0000-4000-8003-000000000001',
          'nulling card_comments.board_id does not stick (recomputed)');

-- card_assignees, card_tags and card_counters have no UPDATE policy,
-- so no authenticated role can reach these statements at all — the
-- recompute is proven at the engine level (a superuser-driven
-- maintenance write, say a future repair script, must not be able to
-- strand a row's scope either).
select is(pg_temp.affected(
  $q$update public.card_assignees set board_id = null
      where team_id = public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003')
        and card_id = (select k.id from public.cards k
          where k.board_id = '5eed0000-0000-4000-8003-000000000001' and k.title = 'Seed card 1')$q$),
  1, 'the card_assignees board null-scope probe matched one row');
select is(pg_temp.affected(
  $q$update public.card_tags set board_id = null
      where tag_id = '5eed0000-0000-4000-8006-0000000000a1'
        and card_id in (select k.id from public.cards k
                         where k.board_id = '5eed0000-0000-4000-8003-000000000001'
                           and k.title = 'Seed card 1')$q$),
  1, 'the card_tags board null-scope probe matched one row');
select is(pg_temp.affected(
  $q$update public.card_counters set board_id = null
      where card_id in (select c.card_id from pg_temp.card_comments c
                         where c.body = 'pgtap counters probe comment')$q$),
  1, 'the card_counters board null-scope probe matched one row');
select is((select ca.board_id from public.card_assignees ca
          where ca.team_id = public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003')
            and ca.card_id = (select k.id from public.cards k
          where k.board_id = '5eed0000-0000-4000-8003-000000000001' and k.title = 'Seed card 1')),
          '5eed0000-0000-4000-8003-000000000001',
          'nulling card_assignees.board_id does not stick (recomputed)');
select is((select ct.board_id from public.card_tags ct
          where ct.tag_id = '5eed0000-0000-4000-8006-0000000000a1'
            and ct.card_id in (select k.id from public.cards k
                                where k.board_id = '5eed0000-0000-4000-8003-000000000001'
                                  and k.title = 'Seed card 1')),
          '5eed0000-0000-4000-8003-000000000001',
          'nulling card_tags.board_id does not stick (recomputed)');
select is((select cc.board_id from public.card_counters cc
          where cc.card_id in (select c.card_id from pg_temp.card_comments c
                               where c.body = 'pgtap counters probe comment')),
          (select k.board_id from public.cards k
           where k.id in (select c.card_id from pg_temp.card_comments c
                          where c.body = 'pgtap counters probe comment')),
          'nulling card_counters.board_id does not stick (recomputed)');

-- ── the card's scope key is immutable once set ────────────────────────────
-- (boards.workspace_id and teams.workspace_id are 0092's guards, card
-- #239 — their assertions live in 06_workspace_guard.test.sql, not
-- here.) Mia: a seeded NON-owner editor (explicit edit on Roadmap) —
-- the update-policy arm that could touch this column without being an
-- owner.
select set_config('request.jwt.claims',
  json_build_object('sub', '5eed0000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true);
set role authenticated;
select throws_ok(
  $q$update public.cards set board_id = '5eed0000-0000-4000-8003-000000000002'::uuid
      where id = (select k.id from public.cards k
                  where k.board_id = '5eed0000-0000-4000-8003-000000000001'
                    and k.title = 'Seed card 1')$q$,
  'P0001',
  'cards.board_id is immutable once set — a move would strand every child row''s denormalized scope (card #126)',
  'an editor cannot move a card to another board');
select is(pg_temp.affected(
  $q$update public.cards set description = 'pgtap immutability probe'
      where id = (select k.id from public.cards k
                  where k.board_id = '5eed0000-0000-4000-8003-000000000001'
                    and k.title = 'Seed card 1')$q$),
  1, 'the same editor can still edit the card');
reset role;

-- ── no row anywhere disagrees with its parent ─────────────────────────────
select is((select count(*)::int from public.team_members tm
           join public.teams t on t.id = tm.team_id
          where tm.workspace_id is distinct from t.workspace_id), 0,
          'team_members.workspace_id matches teams.workspace_id');
select is((select count(*)::int from public.board_access ba
           join public.boards b on b.id = ba.board_id
          where ba.workspace_id is distinct from b.workspace_id), 0,
          'board_access.workspace_id matches boards.workspace_id');
select is((select count(*)::int from pg_temp.board_messages m
           join public.boards b on b.id = m.board_id
          where m.workspace_id is distinct from b.workspace_id), 0,
          'board_messages.workspace_id matches boards.workspace_id');
select is((select count(*)::int from pg_temp.card_comments c
           join public.cards k on k.id = c.card_id
           join public.boards b on b.id = k.board_id
          where c.workspace_id is distinct from b.workspace_id), 0,
          'card_comments.workspace_id matches the card''s board''s workspace');
select is((select count(*)::int from public.card_assignees ca
           join public.cards k on k.id = ca.card_id
          where ca.board_id is distinct from k.board_id), 0,
          'card_assignees.board_id matches the card''s board');
select is((select count(*)::int from public.card_tags ct
           join public.cards k on k.id = ct.card_id
          where ct.board_id is distinct from k.board_id), 0,
          'card_tags.board_id matches the card''s board');
select is((select count(*)::int from pg_temp.card_comments c
           join public.cards k on k.id = c.card_id
          where c.board_id is distinct from k.board_id), 0,
          'card_comments.board_id matches the card''s board');
select is((select count(*)::int from public.card_counters cc
           join public.cards k on k.id = cc.card_id
          where cc.board_id is distinct from k.board_id), 0,
          'card_counters.board_id matches the card''s board');

select * from finish();
rollback;
