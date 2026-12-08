-- 28: deleting finished lists (card #268, migration 0115).
--
-- A list with no OPEN cards can be deleted; resolved cards never count.
-- The row is never removed (cards.list_id cascades — 0001): the delete
-- marks it (deleted_at/deleted_by) and the lists SELECT policy hides it,
-- so it disappears from every reader at once while its resolved cards
-- stay, with their timeline. Two trigger guards make the invariants
-- true for EVERY writer: a deleted list is frozen (no rename, no
-- revive) and no card can be created, moved or reordered into it.
-- Unresolve of a card whose list was deleted lands in the board's
-- first LIVE list; an all-deleted board refuses with "add a list
-- first". Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(61);

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write (PostgREST: role authenticated under the caller's
-- JWT), driven exactly like 17_board_write_path.test.sql drives it.
create function pg_temp.web(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute format('select public.%I(%L, %L)', p_op, p_user, p_arg::text) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- The MCP write, the way the edge function makes it: service_role ->
-- mcp_exec, which impersonates the PAT user before dispatch.
create function pg_temp.mcp(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('role', 'service_role', true);
  begin
    select public.mcp_exec(p_user, p_op, p_arg) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- Run one SQL statement AS a user (their JWT, role authenticated) and
-- report the outcome: 'ok' or the SQLSTATE that stopped it.
create function pg_temp.as_user(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_state text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
    v_state := 'ok';
  exception when others then
    v_state := sqlstate;
  end;
  perform set_config('role', v_role, true);
  return v_state;
end $$;

-- One scalar query AS a user (their JWT, role authenticated): the
-- count their RLS lets them see.
create function pg_temp.count_as(p_user uuid, p_sql text) returns bigint
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  n bigint;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql into n;
  perform set_config('role', v_role, true);
  return n;
end $$;

-- Capture a raise the way 11_error_catalogue.test.sql does.
create function pg_temp.orb(p_query text) returns jsonb
language plpgsql as $$
declare
  v_message  text;
  v_detail   text;
  v_sqlstate text;
begin
  execute p_query;
  return jsonb_build_object('ok', true);
exception when others then
  get stacked diagnostics
    v_message  = MESSAGE_TEXT,
    v_detail   = PG_EXCEPTION_DETAIL,
    v_sqlstate = RETURNED_SQLSTATE;
  return jsonb_build_object(
    'ok', false,
    'sqlstate', v_sqlstate,
    'message', v_message,
    'detail', coalesce(v_detail, '{}')::jsonb);
end $$;

-- Capture a raise AS a user (their JWT, role authenticated): the orb
-- shape with claims set, for direct RPC calls.
create function pg_temp.orb_as(p_user uuid, p_query text) returns jsonb
language plpgsql as $$
declare
  v_role    text := (select role_name from base);
  v_message  text;
  v_detail   text;
  v_sqlstate text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_query;
    perform set_config('role', v_role, true);
    return jsonb_build_object('ok', true);
  exception when others then
    get stacked diagnostics
      v_message  = MESSAGE_TEXT,
      v_detail   = PG_EXCEPTION_DETAIL,
      v_sqlstate = RETURNED_SQLSTATE;
    perform set_config('role', v_role, true);
    return jsonb_build_object('ok', false, 'sqlstate', v_sqlstate,
                              'message', v_message,
                              'detail', coalesce(nullif(v_detail, ''), '{}')::jsonb);
  end;
end $$;

-- ── fixtures (supabase/seed.sql) ────────────────────────────────────────
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner, board 1 owner)
-- member:   5eed0000-0000-4000-8000-000000000003 (edit on board 1)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (no access to board 1)
-- ws A:     5eed0000-0000-4000-8001-00000000000a
-- board 1:  5eed0000-0000-4000-8003-000000000001 (Roadmap, 200 cards)
-- list 11:  5eed0000-0000-4000-8004-000000000011 (Backlog, pos 1 — open cards)
-- list 12:  5eed0000-0000-4000-8004-000000000012 (To do, pos 2)
-- list 14:  5eed0000-0000-4000-8004-000000000014 (Done, pos 4 — every card
--           resolved: i % 10 = 9 lands here with resolved_at set)
-- card 001: 5eed0000-0000-4000-8005-000000001001 (board 1, Backlog, open)
-- card 009: 5eed0000-0000-4000-8005-000000001009 (board 1, Done, resolved)
-- card 019: 5eed0000-0000-4000-8005-000000001019 (board 1, Done, resolved)

-- ── A. the rule: only OPEN cards refuse ────────────────────────────────

-- The backlog's open-card count, before anything touches it.
create temp table a_before on commit drop as
select count(*)::int as cards from public.cards
where list_id = '5eed0000-0000-4000-8004-000000000011'::uuid;

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_resolve_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid))
   ->> 'ok'),
  'true',
  'a member resolves one backlog card (resolved cards will not count)');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid))
  $q$,
  'P0001', 'ORB_PRECONDITION',
  'web: a list with an open card refuses to delete');

select throws_ok($q$
  select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid))
  $q$,
  'P0001', 'ORB_PRECONDITION',
  'mcp: the same refusal through mcp_exec (one rule, ADR-5)');

select is(
  (select pg_temp.orb($q$
    select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
       jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid))
    $q$) -> 'detail' ->> 'message'),
  'this list still has open cards — move or resolve them first',
  'the refusal says open cards must be moved or resolved first (the catalogue text)');

select is(
  (select count(*)::int from public.cards
    where list_id = '5eed0000-0000-4000-8004-000000000011'::uuid),
  (select cards from a_before),
  'the refused delete changed nothing (every card still in the backlog)');

-- ── A2. the hard-delete backstop counts only OPEN cards (#225) ─────────
-- guard_list_delete (0060 → 0085) refused a hard row delete while the
-- list held ANY card — resolved ones included — contradicting the #268
-- predicate the soft mark already implements (0115: resolved cards
-- never count). 0126 aligns the backstop: only an unresolved card
-- blocks IT, with the catalogue copy. These pins run inside a
-- savepoint, so the sections below see the fixtures exactly as they
-- were.
--
-- The backstop is not the last word: once it steps aside, the
-- list→cards cascade reaches guard_card_delete (0060) — the capsule
-- refuses to erase card history outside the purge path, so the row
-- and its resolved cards stay. The delete a writer actually takes is
-- the soft mark, already pinned in section B.

savepoint a2_guard;

select is(
  (select pg_temp.orb_as('5eed0000-0000-4000-8000-000000000003'::uuid,
     $$delete from public.lists where id = '5eed0000-0000-4000-8004-000000000011'::uuid$$)
   ->> 'message'),
  'this list still has open cards — move or resolve them first',
  'hard delete: a list with an open card still refuses, with the catalogue copy');

select is(
  (select count(*)::int from public.lists
    where id = '5eed0000-0000-4000-8004-000000000011'::uuid),
  1,
  'the refused hard delete left the row in place');

create temp table a2_before on commit drop as
select count(*)::int as cards from public.cards
where list_id = '5eed0000-0000-4000-8004-000000000014'::uuid;

select is(
  (select pg_temp.orb_as('5eed0000-0000-4000-8000-000000000003'::uuid,
     $$delete from public.lists where id = '5eed0000-0000-4000-8004-000000000014'::uuid$$)
   ->> 'message'),
  'cards cannot be deleted — resolve them instead',
  'hard delete of a fully-resolved list: the list guard steps aside, and the card capsule guard keeps the history');

select is(
  (select count(*)::int from public.lists
    where id = '5eed0000-0000-4000-8004-000000000014'::uuid),
  1,
  'the hard delete changed nothing — the row and its resolved cards stay (0115)');

select is(
  (select count(*)::int from public.cards
    where list_id = '5eed0000-0000-4000-8004-000000000014'::uuid),
  (select cards from a2_before),
  'every resolved card survived the refused hard delete');

rollback to savepoint a2_guard;

-- ── B. deleting a list that holds only resolved cards keeps them ───────

-- Timeline stakes: the events that must survive the delete.
create temp table b_before on commit drop as
select
  (select count(*)::int from public.cards
    where list_id = '5eed0000-0000-4000-8004-000000000014'::uuid) as cards,
  (select count(*)::int from public.events e
    where e.card_id in (select c.id from public.cards c
                        where c.list_id = '5eed0000-0000-4000-8004-000000000014'::uuid)) as events;

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000014'::uuid))
   -> 'data' ->> 'deleted'),
  'true',
  'a list holding only resolved cards deletes');

select is(
  (select count(*)::int from public.cards
    where list_id = '5eed0000-0000-4000-8004-000000000014'::uuid),
  (select cards from b_before),
  'every card is kept (the row was not removed — no cascade)');

select is(
  (select count(*)::int from public.cards
    where list_id = '5eed0000-0000-4000-8004-000000000014'::uuid
      and resolved_at is not null),
  (select cards from b_before),
  'the kept cards are the resolved ones, still marked resolved');

select is(
  (select count(*)::int from public.events e
    where e.card_id in (select c.id from public.cards c
                        where c.list_id = '5eed0000-0000-4000-8004-000000000014'::uuid)),
  (select events from b_before),
  'every timeline event survived the delete');

select is(
  (select (deleted_at is not null and deleted_by = public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000001'))
     from public.lists l where l.id = '5eed0000-0000-4000-8004-000000000014'::uuid),
  true,
  'the row stays, marked deleted_at/deleted_by by the deleter');

select is(
  (select exists (
     select 1 from public.events e
     where e.entity_type = 'list' and e.kind = 'list.deleted'
       and e.entity_id = '5eed0000-0000-4000-8004-000000000014'::uuid
       and e.board_id = '5eed0000-0000-4000-8003-000000000001'::uuid)),
  true,
  'the list.deleted trail row is logged (anchors the replay, rides the fold)');

-- ── C. the deleted list shows nowhere ───────────────────────────────────

select is(
  pg_temp.count_as('5eed0000-0000-4000-8000-000000000003'::uuid,
    $q$select count(*) from public.lists
      where id = '5eed0000-0000-4000-8004-000000000014'::uuid$q$),
  0::bigint,
  'a member''s snapshot cannot see the deleted list (the SELECT policy hides it)');

select is(
  pg_temp.count_as('5eed0000-0000-4000-8000-000000000001'::uuid,
    $q$select count(*) from public.lists
      where id = '5eed0000-0000-4000-8004-000000000014'::uuid$q$),
  0::bigint,
  'not even the deleter sees it again');

select is(
  (select jsonb_array_length(r -> 'data' -> 'lists')
     from (select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'get_board',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid)) as r) t),
  3,
  'MCP get_board lists the board''s LIVE lists only (4 minus the deleted one)');

select is(
  (select exists (
     select 1 from jsonb_array_elements(r -> 'data' -> 'lists') l
     where l ->> 'id' = '5eed0000-0000-4000-8004-000000000014')
     from (select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'get_board',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid)) as r) t),
  false,
  'MCP get_board does not include the deleted list');

select is(
  pg_temp.count_as('5eed0000-0000-4000-8000-000000000003'::uuid,
    $q$select count(*) from public.cards
      where list_id = '5eed0000-0000-4000-8004-000000000014'::uuid$q$),
  (select cards from b_before)::bigint,
  'the deleted list''s resolved cards stay findable (cards RLS is unchanged)');

select throws_ok($q$
  select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'get_cards',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000014'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'mcp: get_cards on a deleted list is NOT_FOUND');

-- ── D. nothing can act on a deleted list ───────────────────────────────

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000014'::uuid,
                        'title', 'Ghost'))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'web: a card cannot be created in the deleted list');

select throws_ok($q$
  select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_card',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000014'::uuid,
                        'title', 'Ghost'))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'mcp: the same refusal through mcp_exec');

-- A live card for the move/refusal tests.
create temp table mover on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
           jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000012'::uuid,
                              'title', 'Mover')) -> 'data' ->> 'card_id')::uuid as card_id;

select ok((select card_id from mover) is not null, 'a live card lands in the to-do list');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
     jsonb_build_object('card_id', (select card_id from mover)::text,
                        'list_id', '5eed0000-0000-4000-8004-000000000014'::uuid,
                        'position', 500))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'web: a card cannot be moved into the deleted list');

select is(
  pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid, $sql$
    insert into public.cards (board_id, list_id, title, position, created_by)
    values ('5eed0000-0000-4000-8003-000000000001',
            '5eed0000-0000-4000-8004-000000000014',
            'Backdoor', 1, '5eed0000-0000-4000-8000-000000000001')
  $sql$),
  'P0001',
  'the trigger guard refuses a direct INSERT into the deleted list (every writer)');

-- as_user's block runs under the authenticated role, which owns nothing
-- in pg_temp — the mover id is inlined as a literal (test 27's
-- convention: literal-only SQL under as_user).
select is(
  pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid, format($sql$
    update public.cards set list_id = '5eed0000-0000-4000-8004-000000000014'
    where id = %L
  $sql$, (select card_id from mover)::text)),
  'P0001',
  'the trigger guard refuses a direct MOVE into the deleted list (every writer)');

select is(
  (select list_id::text from public.cards where id = (select card_id from mover)),
  '5eed0000-0000-4000-8004-000000000012',
  'the refused direct move left the card where it was');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000014'::uuid,
                        'name', 'Zombie'))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'web: a deleted list cannot be renamed (it is invisible to the op)');

-- Postgres applies the SELECT policy to UPDATE targeting (CREATE
-- POLICY, Table 308): the hidden row is filtered out BEFORE any
-- trigger, so the direct writes below match zero rows, silently. The
-- freeze is enforced; the mechanism is RLS, not the raise.
select is(
  pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid, $sql$
    update public.lists set name = 'Zombie'
    where id = '5eed0000-0000-4000-8004-000000000014'
  $sql$),
  'ok',
  'a direct rename matches zero rows (no error — RLS filters it out)');

select is(
  (select name from public.lists where id = '5eed0000-0000-4000-8004-000000000014'),
  'Done',
  'the direct rename changed nothing');

select is(
  pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid, $sql$
    update public.lists set deleted_at = null
    where id = '5eed0000-0000-4000-8004-000000000014'
  $sql$),
  'ok',
  'a direct revive matches zero rows (no error — RLS filters it out)');

select is(
  (select deleted_at is not null from public.lists
    where id = '5eed0000-0000-4000-8004-000000000014'),
  true,
  'the direct revive changed nothing');

-- The mark has ONE write path. An invoker UPDATE that sets deleted_at
-- is refused by the SELECT policy itself: Postgres re-checks the SELECT
-- policy on the NEW row whenever an UPDATE reads the relation (CREATE
-- POLICY, Table 308), and the marked row fails `deleted_at is null`.
-- Only the op — through the definer helper — writes the mark.
select is(
  pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid, $sql$
    update public.lists set deleted_at = now(), deleted_by = auth.uid()
    where id = '5eed0000-0000-4000-8004-000000000012'
  $sql$),
  '42501',
  'a direct PostgREST mark is refused (the SELECT policy rejects the marked new row)');

select is(
  (select deleted_at is null from public.lists
    where id = '5eed0000-0000-4000-8004-000000000012'),
  true,
  'the refused direct mark changed nothing');

-- The helper is its own gate (definer, callable directly): a viewer
-- keeps the same NOT_FOUND the op gives them.
select is(
  (select pg_temp.orb_as('5eed0000-0000-4000-8000-000000000004'::uuid, $q$
     select public.mark_list_deleted('5eed0000-0000-4000-8004-000000000012'::uuid)
   $q$) ->> 'message'),
  'ORB_NOT_FOUND',
  'a viewer calling the mark helper directly keeps NOT_FOUND');

select is(
  (select pg_temp.orb_as('5eed0000-0000-4000-8000-000000000003'::uuid, $q$
     select public.mark_list_deleted('5eed0000-0000-4000-8004-000000000011'::uuid)
   $q$) ->> 'message'),
  'ORB_PRECONDITION',
  'a member calling the mark helper on an open-card list keeps the PRECONDITION');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001019'::uuid,
                        'title', 'Still editable'))
   ->> 'ok'),
  'true',
  'a resolved card INSIDE the deleted list stays editable (same-list updates pass)');

-- ── E. unresolve: first live list, or "add a list first" ───────────────

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_unresolve_card',
     jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001009'::uuid))
   -> 'data' ->> 'list_id'),
  '5eed0000-0000-4000-8004-000000000011',
  'unresolving a card of a deleted list returns it to the board''s first live list');

select is(
  (select exists (
     select 1 from public.events e
     where e.card_id = '5eed0000-0000-4000-8005-000000001009'::uuid
       and e.kind = 'moved'
       and e.detail ->> 'reason' = 'previous list deleted')),
  true,
  'the trail records "previous list deleted" for the healed unresolve');

-- A board with no live list refuses the unresolve ("add a list first").
create temp table capsule on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
           jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                              'name', 'Capsule')) -> 'data' ->> 'board_id')::uuid as board_id;

select ok((select board_id from capsule) is not null, 'the capsule board is created');

select is(
  (select count(*)::int from public.lists l
    where l.board_id = (select board_id from capsule) and l.deleted_at is null),
  3, 'the fresh board starts with three live lists');

create temp table capsule_card on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
           jsonb_build_object(
             'list_id', (select l.id::text from public.lists l
                          where l.board_id = (select board_id from capsule)
                            and l.deleted_at is null
                          order by l.position limit 1),
             'title', 'Capsule card')) -> 'data' ->> 'card_id')::uuid as card_id;

select ok((select card_id from capsule_card) is not null,
          'the capsule card lands in the capsule''s first list');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_resolve_card',
     jsonb_build_object('card_id', (select card_id from capsule_card)::text)) ->> 'ok'),
  'true',
  'the capsule card resolves');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', (select l.id::text from public.lists l
       where l.board_id = (select board_id from capsule)
         and l.deleted_at is null order by l.position limit 1))) ->> 'ok'),
  'true',
  'the list holding the RESOLVED capsule card deletes (resolved cards do not count)');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', (select l.id::text from public.lists l
       where l.board_id = (select board_id from capsule)
         and l.deleted_at is null order by l.position limit 1))) ->> 'ok'),
  'true', 'capsule list 2 deletes (empty)');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', (select l.id::text from public.lists l
       where l.board_id = (select board_id from capsule)
         and l.deleted_at is null order by l.position limit 1))) ->> 'ok'),
  'true', 'capsule list 3 deletes (empty)');

select is(
  (select count(*)::int from public.lists l
    where l.board_id = (select board_id from capsule) and l.deleted_at is null),
  0, 'the capsule board has no live list left');

select is(
  (select pg_temp.orb($q$
    select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_unresolve_card',
       jsonb_build_object('card_id', (select card_id from capsule_card)::text))
    $q$) -> 'detail' ->> 'message'),
  'the board has no lists to restore this card to — add a list first',
  'an all-deleted board refuses the unresolve with "add a list first"');

-- ── F. idempotency: replayed delete and replayed create ────────────────

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000014'::uuid))
   -> 'data' ->> 'already_gone'),
  'true',
  'a replayed delete of the soft-deleted list reports already_gone');

select throws_ok($q$
  select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000014'::uuid))
  $q$,
  'P0001', 'ORB_NOT_FOUND',
  'an outsider''s replayed delete keeps the identical NOT_FOUND');

create temp table stamped on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
           jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::text,
                              'name', 'Short-lived',
                              'client_op', '5eed2680-0000-4000-8000-0000000000f1'::uuid))
         -> 'data' ->> 'list_id')::uuid as list_id;

select ok((select list_id from stamped) is not null, 'the stamped list is created');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', (select list_id from stamped)::text)) ->> 'ok'),
  'true', 'the stamped list deletes (empty)');

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
     jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::text,
                        'name', 'Short-lived',
                        'client_op', '5eed2680-0000-4000-8000-0000000000f1'::uuid))
   -> 'data' ->> 'list_id'),
  (select list_id from stamped)::text,
  'a replayed create answers with its own deleted row (wherever it sits now)');

select is(
  (select count(*)::int from public.lists l
    where l.client_op = '5eed2680-0000-4000-8000-0000000000f1'::uuid),
  1, 'the replay did not mint a second row');

-- ── G. account deletion must not be blocked by the mark ────────────────
-- 0011's rule, restated for deleted_by: the FK is ON DELETE SET NULL,
-- and the RI action is a plain UPDATE on the deleted row — the frozen
-- guard must let exactly that through. A member (no owned board, so
-- no cascade off boards.owner_id can muddy the repro) deletes a list;
-- deleting their profile nulls deleted_by.

create temp table member_list on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_create_list',
           jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::text,
                              'name', 'Members only')) -> 'data' ->> 'list_id')::uuid as list_id;

select is(
  (select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_delete_list',
     jsonb_build_object('list_id', (select list_id from member_list)::text)) ->> 'ok'),
  'true', 'the member''s list deletes (empty)');

select lives_ok(
  $$delete from public.accounts where id = '5eed0000-0000-4000-8000-000000000003'::uuid$$,
  'the account deletion completes (deleted lists do not hold it back)');

select is(
  (select (deleted_at is not null and public.account_of(deleted_by) is null
           and deleted_by is not null)
     from public.lists l where l.id = (select list_id from member_list)),
  true,
  'the deleted list kept its mark; deleted_by still names the person team');

-- The exception is exactly one shape. The test role bypasses RLS, so
-- this rename reaches the frozen row and the guard itself: still
-- raised, so the set-null exception did not widen the freeze.
select throws_ok(
  $$update public.lists set name = 'Nope'
    where id = (select list_id from member_list)$$,
  'P0001', 'this list is deleted — it can no longer be changed',
  'a non-FK change on the deleted row still raises (no widening)');

-- And the compare is whole-row: the FK shape with one extra changed
-- column (a rename riding along) still raises — list 14 still carries
-- its deleted_by, so the half-match cannot slip through.
select throws_ok(
  $$update public.lists set deleted_by = null, name = 'Nope'
    where id = '5eed0000-0000-4000-8004-000000000014'$$,
  'P0001', 'this list is deleted — it can no longer be changed',
  'the FK shape plus one other changed column still raises (whole-row compare)');

select * from finish();
rollback;
