-- 34: the notification read path respects board access (card #225).
--
-- Migration 0125 pins the READ half of the write contract 0111
-- stated: a board-scoped notification is visible only when its
-- recipient can see that board. The WRITE half is already held —
-- notify_new_assignees (0113) and the mention writers filter their
-- recipients through user_board_access_for, and test 25 pins the
-- non-delivery. What 0125 closes is "keep receiving": rows written
-- earlier (before a filter existed, or before an access revocation)
-- stayed readable under 0020's user_id-only policy. Pinned here:
--   * an assignment about a board you cannot see is unreadable;
--   * an assignment about a board you CAN see still reads;
--   * the loss notes (access_revoked, access_denied) survive — they
--     are the news about the board you cannot see;
--   * losing access mid-flight hides the earlier rows;
--   * board-less rows are untouched.
-- The fixture ids mirror supabase/seed.sql (test 25's header).
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- A scalar read as a seeded user (role authenticated under their JWT):
-- the PostgREST shape, RLS included.
create function pg_temp.count_as(p_user uuid, p_sql text) returns integer
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_count integer;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql into v_count;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return v_count;
end $$;

-- ── fixtures ──────────────────────────────────────────────────────────────
-- owner:    …8000-…-01 (ws A owner) · Mia: …003 (Roadmap/Private edit,
--           Announcements view) · Vic: …004 (Roadmap + Announcements view,
--           NO access to Private) · outsider: …005 (no workspace)
-- boards A: 8003-…-01 Roadmap · -03 Private
--
-- The rows below are written directly (the test role, RLS bypassed) —
-- they stand for rows the pre-0113 writers landed, plus the loss notes
-- the definer writers still address to people who cannot see the board.
insert into public.notifications (user_id, kind, board_id, actor_id) values
  ('5eed0000-0000-4000-8000-000000000004', 'assignment',
   '5eed0000-0000-4000-8003-000000000003', '5eed0000-0000-4000-8000-000000000001'),
  ('5eed0000-0000-4000-8000-000000000004', 'assignment',
   '5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8000-000000000001'),
  ('5eed0000-0000-4000-8000-000000000004', 'access_revoked',
   '5eed0000-0000-4000-8003-000000000003', '5eed0000-0000-4000-8000-000000000001'),
  ('5eed0000-0000-4000-8000-000000000004', 'access_denied',
   '5eed0000-0000-4000-8003-000000000003', '5eed0000-0000-4000-8000-000000000001'),
  ('5eed0000-0000-4000-8000-000000000005', 'assignment',
   '5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8000-000000000001'),
  ('5eed0000-0000-4000-8000-000000000003', 'assignment',
   '5eed0000-0000-4000-8003-000000000003', '5eed0000-0000-4000-8000-000000000001');

-- Vic has no access to Private: the assignment about it is unreadable.
select is(pg_temp.count_as('5eed0000-0000-4000-8000-000000000004'::uuid,
           $q$select count(*) from public.notifications
            where kind = 'assignment'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid$q$), 0,
         'assignment: a board you cannot see, you cannot read');

-- Vic holds view access on Roadmap: the assignment about it still reads.
select is(pg_temp.count_as('5eed0000-0000-4000-8000-000000000004'::uuid,
           $q$select count(*) from public.notifications
            where kind = 'assignment'
              and board_id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$), 1,
         'assignment: a board you can see, you still read');

-- The loss notes survive: they are the news about the invisible board.
select is(pg_temp.count_as('5eed0000-0000-4000-8000-000000000004'::uuid,
           $q$select count(*) from public.notifications
            where kind = 'access_revoked'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid$q$), 1,
         'access_revoked: readable even though the board is not');
select is(pg_temp.count_as('5eed0000-0000-4000-8000-000000000004'::uuid,
           $q$select count(*) from public.notifications
            where kind = 'access_denied'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid$q$), 1,
         'access_denied: readable even though the board is not');

-- The outsider (no workspace at all) reads no board-scoped row.
select is(pg_temp.count_as('5eed0000-0000-4000-8000-000000000005'::uuid,
           $q$select count(*) from public.notifications
            where kind = 'assignment'$q$), 0,
         'outsider: no board-scoped row reads, whatever it once said');

-- Mia edits Private: her assignment about it reads (the ladder's own
-- positive control).
select is(pg_temp.count_as('5eed0000-0000-4000-8000-000000000003'::uuid,
           $q$select count(*) from public.notifications
            where kind = 'assignment'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid$q$), 1,
         'recipient with access: the assignment still reads');

-- ── losing access mid-flight: "keep receiving" stops at the ladder ────────
delete from public.board_access
 where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
   and team_id in (select t.id from public.teams t where t.kind = 'person' and t.account_id = '5eed0000-0000-4000-8000-000000000004'::uuid);

select is(pg_temp.count_as('5eed0000-0000-4000-8000-000000000004'::uuid,
           $q$select count(*) from public.notifications
            where kind = 'assignment'
              and board_id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$), 0,
         'revoke: the earlier assignment reads no more');

-- ...while the revoke note itself (board-scoped, same board) reads.
insert into public.notifications (user_id, kind, board_id, actor_id) values
  ('5eed0000-0000-4000-8000-000000000004', 'access_revoked',
   '5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8000-000000000001');
select is(pg_temp.count_as('5eed0000-0000-4000-8000-000000000004'::uuid,
           $q$select count(*) from public.notifications
            where kind = 'access_revoked'
              and board_id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$), 1,
         'revoke: the note about the loss still reads');

-- ── board-less rows are untouched ──────────────────────────────────────────
insert into public.notifications (user_id, kind, actor_id, body) values
  ('5eed0000-0000-4000-8000-000000000005', 'invite',
   '5eed0000-0000-4000-8000-000000000001', 'a workspace');
select is(pg_temp.count_as('5eed0000-0000-4000-8000-000000000005'::uuid,
           $q$select count(*) from public.notifications
            where kind = 'invite'$q$), 1,
         'board-less rows: the recipient reads their own as before');

select*from finish();
rollback;
