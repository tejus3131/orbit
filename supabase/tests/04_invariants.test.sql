-- Schema invariants the app relies on (capsule guards 0060/0067, the
-- card/list/board check, trigger-maintained numbers and counters).
-- Runs as postgres: these must hold even without RLS. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

select throws_like($$delete from public.cards where id = '5eed0000-0000-4000-8005-000000001001'$$,
                   'cards cannot be deleted%', 'cards cannot be deleted');
select throws_like($$delete from public.tags where id = '5eed0000-0000-4000-8006-0000000000a1'$$,
                   'tags cannot be deleted%', 'tags cannot be deleted');

select throws_ok($$update public.cards set list_id = '5eed0000-0000-4000-8004-000000000021'
                   where id = '5eed0000-0000-4000-8005-000000001001'$$,
                 'P0001', 'card list does not belong to card board', 'a card cannot move to another board''s list');
select throws_ok($$insert into public.cards (board_id, list_id, title)
                   values ('5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8004-0000000000b1', 'cross-workspace')$$,
                 'P0001', 'card list does not belong to card board', 'a card cannot be created on another board''s list');
select lives_ok($$update public.cards set list_id = '5eed0000-0000-4000-8004-000000000014'
                  where id = '5eed0000-0000-4000-8005-000000001001'$$,
                'a card can move between lists of its own board');

-- The purge path is the only way past the guards.
select lives_ok($$select set_config('orbit.purge', 'on', true);
                  delete from public.card_tags where card_id = '5eed0000-0000-4000-8005-000000001004';
                  delete from public.cards where id = '5eed0000-0000-4000-8005-000000001004';
                  select set_config('orbit.purge', '', true)$$,
                'the orbit.purge flag lets the purge path delete a card');

select is((select count(*) from public.cards c join public.boards b on b.id = c.board_id
           group by b.workspace_id, c.number having count(*) > 1 limit 1), null,
          'card numbers are unique per workspace');
select is((select count(*)::int from public.cards c
           join public.card_counters k on k.card_id = c.id
           where k.comment_count <> (select count(*) from public.card_comments m where m.card_id = c.id and m.deleted_at is null)),
          0, 'card_counters.comment_count matches the comments');
select is((select count(*)::int from public.boards b
           where not exists (select 1 from public.board_revisions r where r.board_id = b.id)),
          0, 'every board has a revision row');

-- The inbox's realtime channel filters DELETEs on `user_id`
-- (src/lib/notifications.ts). At DEFAULT identity the old record is only
-- the primary key, the filter can't evaluate, and the event is dropped —
-- resolved access requests lingered in admins' bells (#232). 0091 set
-- FULL; this keeps it set.
select is((select c.relreplident from pg_class c
           where c.oid = 'public.notifications'::regclass),
          'f', 'notifications keep replica identity full (filtered realtime DELETEs)');

-- 0093 pinned the same rule for every table a #126 binding filters on a
-- NON-key column: at DEFAULT identity a DELETE's old record carries only
-- the primary key, the filter can't evaluate, and the revoke /
-- deletion event never reaches the scoped viewers (boards: the
-- dashboard's boards DELETE; the rest: revokes, team and roster
-- changes, chat deletions; card_assignees / card_tags: the board
-- topic's unassign and untag folds). Key-column filters
-- (workspace_members, workspace_invites' own filters) evaluate out of
-- the PK and stay DEFAULT — card_tags is FULL for the BOARD topic's
-- board_id filter, which its tag_id (PK) filter alone would not carry.
-- card_comments and card_counters stay DEFAULT too: their only DELETEs
-- are purge cascades behind cards — comment removal is a soft
-- deleted_at UPDATE, which always carries the new row, and the cards
-- binding (FULL since 0001) carries the card's own DELETE.
select is((select c.relreplident from pg_class c
           where c.oid = 'public.boards'::regclass),
          'f', 'boards keep replica identity full (workspace-filtered DELETEs)');
select is((select c.relreplident from pg_class c
           where c.oid = 'public.teams'::regclass),
          'f', 'teams keep replica identity full (workspace-filtered DELETEs)');
select is((select c.relreplident from pg_class c
           where c.oid = 'public.team_members'::regclass),
          'f', 'team_members keep replica identity full (workspace-filtered DELETEs)');
select is((select c.relreplident from pg_class c
           where c.oid = 'public.board_access'::regclass),
          'f', 'board_access keeps replica identity full (workspace-filtered DELETEs)');
select is((select c.relreplident from pg_class c
           where c.oid = 'public.board_team_access'::regclass),
          'f', 'board_team_access keeps replica identity full (workspace-filtered DELETEs)');
select is((select c.relreplident from pg_class c
           where c.oid = 'public.board_messages'::regclass),
          'f', 'board_messages keeps replica identity full (workspace-filtered DELETEs)');
select is((select c.relreplident from pg_class c
           where c.oid = 'public.card_assignees'::regclass),
          'f', 'card_assignees keep replica identity full (board-filtered DELETEs)');
select is((select c.relreplident from pg_class c
           where c.oid = 'public.card_tags'::regclass),
          'f', 'card_tags keep replica identity full (board-filtered DELETEs)');

select * from finish();
rollback;
