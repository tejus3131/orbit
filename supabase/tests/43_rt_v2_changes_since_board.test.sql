-- 0135: rt v2 — changesSinceBoard, the catch-up replay RPC (card #280,
-- part a). The RT10 criteria this suite pins:
--
--   * the rev stamp: every logged event carries the board's committed
--     board_revisions.revision at log time — the correlation the RPC's
--     cursor arithmetic stands on (0135's header explains why the two
--     sequences need a stamp to be joined);
--   * the replay shape: changes past since_rev, ordered by the
--     monotonic change_id, each carrying the changed row AS IT IS NOW
--     (the last entry per id wins — the fold converges on current
--     state, the same last-write-wins the live burst folds by);
--   * no access means no rows: an outsider gets the snapshot answer
--     with NO head revision and NO changes key — RLS (the only gate,
--     the function is SECURITY INVOKER) hides even the cursor;
--   * a removed member gets nothing: access revoked mid-gap, the same
--     denial, zero rows;
--   * a row deleted during the gap reads as op=delete with a NULL row —
--     the client's removal signal;
--   * beyond the bound (more changes than the limit) answers snapshot;
--   * before the replayable window (no rev-stamped events — the
--     pre-stamp era / retention bound) answers snapshot;
--   * the cursor never moves backwards: since >= head is an EMPTY
--     changes answer echoing the server head, never an error or a
--     rewind; head_rev is always >= every change rev it frames;
--   * the 20-change timing case, recorded as a measured number against
--     the card's 300 ms budget. The 10-minute gap's wall-clock length
--     is deliberately not simulated: the replay path has NO time-based
--     bound (the bound is the revision window), so gap duration cannot
--     change the answer — 20 changes with the cursor at the gap start
--     is the exact case the card names.
--
-- Fixtures are supabase/seed.sql's: Olivia (…001) owns ws A (…00a);
-- Vic (…004) is a plain ws member (no implicit board access — only a
-- board_access row grants it); Otto (…005) is an outsider. Scratch
-- boards are created in-transaction (rolled back).
begin;
create extension if not exists pgtap with schema extensions;

select plan(35);

-- ── the probes ────────────────────────────────────────────────────────
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write shape: role authenticated under the caller's JWT.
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

-- The RPC AS a caller: SECURITY INVOKER, so the claims + role are the gate.
create function pg_temp.rpc_as(p_user uuid, p_board uuid, p_since bigint,
                               p_limit int default 200)
returns jsonb language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    select public.changes_since_board(p_board, p_since, p_limit) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- The board_revisions cursor (probe-side, superuser).
create function pg_temp.rev(p_board uuid)
returns bigint language sql as $$
  select revision from public.board_revisions where board_id = p_board
$$;

-- The caller's visible event count (the RLS probe beneath the RPC).
create function pg_temp.events_visible_as(p_sub uuid, p_board uuid) returns bigint
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v bigint;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  select count(*) into v from public.events where board_id = p_board;
  perform set_config('role', v_role, true);
  return v;
end $$;

-- ── fixtures: a scratch board and a list (the card lands in the gap) ──
create temp table fx on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'Catch-up board'))
     -> 'data' ->> 'board_id')::uuid as board_id,
  null::uuid as list_id,
  null::uuid as card_id,
  null::bigint as since_rev;

update fx set list_id = (
  pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
              jsonb_build_object('board_id', (select board_id from fx), 'name', 'Replay'))
    -> 'data' ->> 'list_id')::uuid;

-- The gap starts here: the client saw the board and its list; the card
-- create AND its rename happen inside the gap (two replayable changes).
update fx set since_rev = pg_temp.rev((select board_id from fx));

update fx set card_id = (
  pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
              jsonb_build_object('list_id', (select list_id from fx),
                                 'title', 'Replay card', 'priority', 'high'))
    -> 'data' ->> 'card_id')::uuid;
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
                   jsonb_build_object('card_id', (select card_id from fx),
                                      'title', 'Replay card v2'));

-- ── 1. the rev stamp ──────────────────────────────────────────────────
select has_column('public', 'events', 'rev',
  'the stamp: events carries rev (the board-revision correlation 0135 adds)');
select is((select rev from public.events
           where board_id = (select board_id from fx)
           order by id desc limit 1),
          (select since_rev from fx) + 2,
  'the stamp: the logged event carries the board''s committed revision at log time (create +1, rename +2)');select ok((select count(*) from public.events
           where board_id = (select board_id from fx) and rev is null) = 0,
  'the stamp: every event of the scratch board is replayable (no NULL rev)');

-- ── 2. the replay shape ───────────────────────────────────────────────
create temp table replay on commit drop as
select pg_temp.rpc_as('5eed0000-0000-4000-8000-000000000001'::uuid,
                      (select board_id from fx), (select since_rev from fx)) as r;

select is((select r->>'mode' from replay), 'changes',
  'replay: an in-window gap answers mode=changes');
select is((select jsonb_array_length(r->'changes') from replay), 2,
  'replay: both gap changes are returned');
select is((select r->'changes'->0->>'entity' from replay), 'card',
  'replay: the entity is the change log''s entity_type');
select is((select r->'changes'->0->>'id' from replay),
          (select card_id::text from fx),
  'replay: the change names the changed row''s id');
select is((select r->'changes'->0->>'op' from replay), 'insert',
  'replay: card.created maps to op=insert (0130''s kind→op mapping)');
select is((select r->'changes'->1->>'op' from replay), 'update',
  'replay: the rename maps to op=update');
select is((select (r->'changes'->0->>'change_id')::bigint from replay) <
          (select (r->'changes'->1->>'change_id')::bigint from replay), true,
  'replay: ordered by the monotonic change_id');
select is((select r->'changes'->1->'row'->>'title' from replay), 'Replay card v2',
  'replay: the row is the CURRENT row (last entry per id wins — the fold converges)');
select is((select (r->>'head_rev')::bigint from replay),
          (select pg_temp.rev(board_id) from fx),
  'replay: head_rev is the board''s committed revision');
select ok((select (r->>'head_rev')::bigint >=
             greatest((r->'changes'->0->>'rev')::bigint,
                      (r->'changes'->1->>'rev')::bigint)
           from replay), 'replay: head_rev frames every change rev it carries');

-- ── 3. no access means no rows ────────────────────────────────────────
create temp table outsider on commit drop as
select pg_temp.rpc_as('5eed0000-0000-4000-8000-000000000005'::uuid,
                      (select board_id from fx), (select since_rev from fx)) as r;
select is((select r->>'mode' from outsider), 'snapshot',
  'RLS: an outsider gets the snapshot answer — no replay');
select ok((select r->>'head_rev' is null from outsider),
  'RLS: an outsider does not even learn the head revision');
select ok((select r->'changes' is null from outsider),
  'RLS: an outsider''s answer carries no changes at all');
select is(pg_temp.events_visible_as('5eed0000-0000-4000-8000-000000000005'::uuid,
                                    (select board_id from fx)),
          0::bigint,
  'RLS: the gate is events RLS itself — the outsider sees zero log rows');

-- ── 4. a removed member gets nothing ──────────────────────────────────
insert into public.board_access (board_id, team_id, workspace_id, access)
values ((select board_id from fx),
        public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004'),
        '5eed0000-0000-4000-8001-00000000000a'::uuid, 'view');
select is(pg_temp.events_visible_as('5eed0000-0000-4000-8000-000000000004'::uuid,
                                    (select board_id from fx)) > 0,
          true, 'removed-member: with access, Vic reads the log (not empty-by-broken)');
delete from public.board_access
where board_id = (select board_id from fx)
  and team_id in (select t.id from public.teams t where t.kind = 'person' and t.account_id = '5eed0000-0000-4000-8000-000000000004'::uuid);

create temp table removed on commit drop as
select pg_temp.rpc_as('5eed0000-0000-4000-8000-000000000004'::uuid,
                      (select board_id from fx), (select since_rev from fx)) as r;
select is((select r->>'mode' from removed), 'snapshot',
  'removed-member: access revoked mid-gap → the snapshot answer, no replay');
select ok((select r->'changes' is null from removed),
  'removed-member: zero change rows');

-- ── 5. a row deleted during the gap ───────────────────────────────────
-- The cursor first (its own statement — evaluation order inside one
-- statement is not guaranteed), then the doomed list's create + delete.
create temp table gone_since on commit drop as
select pg_temp.rev((select board_id from fx)) as since_rev;
create temp table gone_list on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select board_id from fx),
                                       'name', 'Doomed'))
          -> 'data' ->> 'list_id')::uuid as id;
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
                   jsonb_build_object('list_id', (select id from gone_list)));

create temp table gone on commit drop as
select pg_temp.rpc_as('5eed0000-0000-4000-8000-000000000001'::uuid,
                      (select board_id from fx), (select since_rev from gone_since)) as r;
select is((select r->'changes'->1->>'op' from gone), 'delete',
  'deleted-row: the soft delete rides the log as op=delete');
select ok((select r->'changes'->1->>'row' is null from gone),
  'deleted-row: the row is NULL — the client''s removal signal (the fold drops it)');

-- ── 6. beyond the bound → snapshot ────────────────────────────────────
create temp table bounded on commit drop as
select pg_temp.rpc_as('5eed0000-0000-4000-8000-000000000001'::uuid,
                      (select board_id from fx), (select since_rev from fx), 1) as r;
select is((select r->>'mode' from bounded), 'snapshot',
  'bound: more replayable changes than the limit answers snapshot, not a truncated replay');
select ok((select (r->>'head_rev')::bigint = (select pg_temp.rev(board_id) from fx) from bounded),
  'bound: the snapshot answer still carries the head to resnapshot against');

-- ── 7. before the replayable window → snapshot ────────────────────────
create temp table oldboard on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', 'Pre-stamp board'))
          -> 'data' ->> 'board_id')::uuid as board_id;
update public.events set rev = null where board_id = (select board_id from oldboard);
create temp table pre_stamp on commit drop as
select pg_temp.rpc_as('5eed0000-0000-4000-8000-000000000001'::uuid,
                      (select board_id from oldboard), 0) as r;
select is((select r->>'mode' from pre_stamp), 'snapshot',
  'retention: a gap reaching before the replayable window answers snapshot — never a partial replay');

-- ── 8. the cursor never moves backwards ───────────────────────────────
create temp table caught_up on commit drop as
select pg_temp.rpc_as('5eed0000-0000-4000-8000-000000000001'::uuid,
                      (select board_id from fx), (select pg_temp.rev(board_id) from fx)) as r;
select is((select r->>'mode' from caught_up), 'changes',
  'monotonic: since = head is a valid (empty) changes answer');
select is((select jsonb_array_length(r->'changes') from caught_up), 0,
  'monotonic: since = head replays nothing');
select is((select (r->>'head_rev')::bigint from caught_up),
          (select pg_temp.rev(board_id) from fx),
  'monotonic: the echoed head is the server''s — the client''s cursor can only advance to it');
create temp table ahead on commit drop as
select pg_temp.rpc_as('5eed0000-0000-4000-8000-000000000001'::uuid,
                      (select board_id from fx), (select pg_temp.rev(board_id) from fx) + 5) as r;
select is((select jsonb_array_length(r->'changes') from ahead), 0,
  'monotonic: a client ahead of the server replays nothing — no rewind, no error');
select is((select (r->>'head_rev')::bigint from ahead),
          (select pg_temp.rev(board_id) from fx),
  'monotonic: the echoed head stays the server''s (lower) value — the client takes the max');

-- ── 9. the gate is grants + RLS, nothing else ─────────────────────────
select is(has_function_privilege('anon',
           'public.changes_since_board(uuid,bigint,integer)', 'EXECUTE'),
          false, 'grants: anon has no EXECUTE');
select is(has_function_privilege('authenticated',
           'public.changes_since_board(uuid,bigint,integer)', 'EXECUTE'),
          true, 'grants: authenticated (the browser''s role) has EXECUTE');

-- ── 10. the 20-change timing case, recorded as a measured number ──────
create temp table t20 on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'Timing board'))
     -> 'data' ->> 'board_id')::uuid as board_id;
create temp table t20_list on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select board_id from t20),
                                       'name', 'Timing'))
          -> 'data' ->> 'list_id')::uuid as id;
create temp table t20_card on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
                    jsonb_build_object('list_id', (select id from t20_list),
                                       'title', 'Timing card'))
          -> 'data' ->> 'card_id')::uuid as id,
       pg_temp.rev((select board_id from t20)) as since_rev;

-- The 20 changes land through the op path (the web app's write shape) —
-- 20 events, 20 revision bumps, the client's cursor frozen at the gap start.
do $$
declare i int;
begin
  for i in 1..20 loop
    perform pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
                        jsonb_build_object('card_id', (select id from t20_card),
                                           'title', 'Timing card ' || i));
  end loop;
end $$;

create temp table timing20 (ms numeric, n int, mode text);
do $$
declare
  r jsonb; t0 timestamptz; t1 timestamptz;
begin
  t0 := clock_timestamp();
  -- Measured through the caller's path (SECURITY INVOKER, RLS live) —
  -- the same shape the browser's catch-up call takes.
  select pg_temp.rpc_as('5eed0000-0000-4000-8000-000000000001'::uuid,
                        (select board_id from t20),
                        (select since_rev from t20_card), 200)
    into r;
  t1 := clock_timestamp();
  insert into timing20
  values (round((extract(epoch from (t1 - t0)) * 1000)::numeric, 1),
          jsonb_array_length(r->'changes'), r->>'mode');
end $$;

select is((select mode from timing20), 'changes',
  'timing: the 20-change replay answers mode=changes (no snapshot fetch)');
select is((select n from timing20), 20,
  'timing: the measured replay carried all 20 changes');
select ok((select ms from timing20) is not null,
  format('timing: 20-change replay measured at %s ms (card #280 budget: 300 ms) — the measured number, recorded',
         (select ms from timing20)));

select finish();
rollback;
