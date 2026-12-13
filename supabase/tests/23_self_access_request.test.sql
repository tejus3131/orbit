-- 0109: the 403 page's self-request (card #119). Vic is a workspace
-- member with no access to Private (...0003) — exactly the person the
-- denied board page is for. Otto has no workspace at all, Bea owns
-- workspace B (Mia is in both A and B; Bea is not in A). Board
-- ...0004 (Announcements) is Vic's second workspace-A board, used to
-- isolate the scope/op checks from the pending-request dedupe.
-- Every rule of the migration's contract, one test each. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

-- A notification with the event it points at, named as the assertions
-- below read it.
create temp view notices with (security_invoker = true) as
select n.id, n.account_id as user_id, n.seen_at, n.created_at, n.event_id,
       e.kind, e.board_id, e.card_id, e.agent,
       e.detail->>'body' as body, e.detail->>'href' as href,
       a.account_id as actor_id,
       case when s.kind = 'person' then s.account_id end as subject_id,
       case when s.kind <> 'person' then s.id end as subject_team_id
  from public.notifications n
  join public.events e on e.id = n.event_id
  left join public.teams a on a.id = e.actor_id
  left join public.teams s on s.id = e.subject;
grant select on notices to authenticated, service_role, anon;


-- The one neutral reply every path shares (no board/workspace ids, no
-- counts — the function must never be an existence oracle).
create function pg_temp.neutral() returns jsonb language sql as $$
  select '{"ok":true,"data":{"requested":true}}'::jsonb
$$;

-- Act as p_sub and self-request p_board (p_scope / p_ws_ops verbatim).
-- Only for calls that must SUCCEED: a raised error would skip the
-- reset and leave the session as authenticated.
create function pg_temp.self_req(p_sub text, p_board text, p_scope uuid[] default null, p_ws_ops jsonb default null) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select public.self_request_board_access(
    p_sub::uuid, jsonb_build_object('board_id', p_board), p_scope, p_ws_ops)
  into r;
  reset role;
  return r;
end $$;

delete from public.notifications n using public.events e where e.id = n.event_id and e.kind = 'access_request';

-- ── the function's shape ───────────────────────────────────────────────
select ok((select p.prosecdef from pg_proc p
           where p.oid = 'public.self_request_board_access(uuid, jsonb, uuid[], jsonb)'::regprocedure),
          'self_request_board_access is SECURITY DEFINER (board RLS hides the row from the asker)');
select is((select p.proconfig from pg_proc p
           where p.oid = 'public.self_request_board_access(uuid, jsonb, uuid[], jsonb)'::regprocedure),
          ARRAY['search_path=public'], 'its search_path is pinned');
select ok(not has_function_privilege('anon', 'public.self_request_board_access(uuid, jsonb, uuid[], jsonb)', 'execute'),
          'anon cannot execute it');
select ok(has_function_privilege('authenticated', 'public.self_request_board_access(uuid, jsonb, uuid[], jsonb)', 'execute'),
          'a signed-in user can');

-- ── the requester is always the JWT subject ────────────────────────────
select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $$select public.self_request_board_access('5eed0000-0000-4000-8000-000000000003'::uuid, '{"board_id":"5eed0000-0000-4000-8003-000000000003"}')$$,
  'P0001', 'ORB_FORBIDDEN', 'the requester must be the JWT subject — asking as someone else is refused');
reset role;

-- ── the neutral reply, before anything can be recorded ──────────────────
select is(pg_temp.self_req('5eed0000-0000-4000-8000-000000000005', '5eed0000-0000-4000-8003-000000000003'),
          pg_temp.neutral(), 'an outsider gets the neutral reply');
select is(pg_temp.self_req('5eed0000-0000-4000-8000-000000000004', '5eed0000-0000-4000-8003-0000000000ff'),
          pg_temp.neutral(), 'a board that does not exist gets the same neutral reply');
select is(pg_temp.self_req('5eed0000-0000-4000-8000-000000000004', 'not-a-uuid'),
          pg_temp.neutral(), 'a malformed board id gets it too (no cast error to catch)');
select is(pg_temp.self_req('5eed0000-0000-4000-8000-000000000006', '5eed0000-0000-4000-8003-000000000003'),
          pg_temp.neutral(), 'another workspace''s owner gets it too');
select is((select count(*)::int from pg_temp.notices
           where kind = 'access_request' and board_id = '5eed0000-0000-4000-8003-000000000003'),
          0, 'and none of them wrote anything');

-- ── the recorded self-request ──────────────────────────────────────────
-- Vic: a workspace member denied the board — the 403 page's person.
select is(pg_temp.self_req('5eed0000-0000-4000-8000-000000000004', '5eed0000-0000-4000-8003-000000000003'),
          pg_temp.neutral(), 'the recorded request replies with the SAME neutral jsonb');
select is((select count(*)::int from pg_temp.notices n
           where n.kind = 'access_request' and n.board_id = '5eed0000-0000-4000-8003-000000000003'),
          2, 'every workspace owner/admin (Olivia + Adam) was asked once');
select ok(not exists (
  select 1 from pg_temp.notices n
  where n.kind = 'access_request' and n.board_id = '5eed0000-0000-4000-8003-000000000003'
    and (n.user_id not in ('5eed0000-0000-4000-8000-000000000001', '5eed0000-0000-4000-8000-000000000002')
         or n.subject_id is distinct from '5eed0000-0000-4000-8000-000000000004'
         or n.actor_id is distinct from '5eed0000-0000-4000-8000-000000000004'
         or n.body is not null)),
  'the rows are the caller as actor AND subject, no body — the op''s shape');

-- ── repeat asks while pending send nothing new ─────────────────────────
select is(pg_temp.self_req('5eed0000-0000-4000-8000-000000000004', '5eed0000-0000-4000-8003-000000000003'),
          pg_temp.neutral(), 'a repeat ask while pending still replies neutrally');
select is((select count(*)::int from pg_temp.notices n
           where n.kind = 'access_request' and n.board_id = '5eed0000-0000-4000-8003-000000000003'),
          2, 'and sends nothing new (the op''s dedupe, 0090)');

-- ── no access is ever granted ──────────────────────────────────────────
select is((select count(*)::int from public.board_person_grants
           where board_id = '5eed0000-0000-4000-8003-000000000003'
             and user_id = '5eed0000-0000-4000-8000-000000000004'),
          0, 'no board_access row appeared for the asker');
select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000004","role":"authenticated"}', true);
set local role authenticated;
select is(public.user_board_access('5eed0000-0000-4000-8003-000000000003'), null,
         'the asker is still denied the board');
reset role;

-- ── the scope/op checks (for the day an MCP tool reaches the function) ──
-- Board ...0004: Vic is a workspace member with no pending request there,
-- so only the scope/op arguments can block the write.
select is(pg_temp.self_req('5eed0000-0000-4000-8000-000000000004', '5eed0000-0000-4000-8003-000000000004',
                           ARRAY['5eed0000-0000-4000-8001-00000000000b']::uuid[], null),
          pg_temp.neutral(), 'a connection scoped to another workspace writes nothing');
select is(pg_temp.self_req('5eed0000-0000-4000-8000-000000000004', '5eed0000-0000-4000-8003-000000000004',
                           null, '{"*":[]}'::jsonb),
          pg_temp.neutral(), 'a connection with the op withheld writes nothing');
select is((select count(*)::int from pg_temp.notices
           where kind = 'access_request' and board_id = '5eed0000-0000-4000-8003-000000000004'),
          0, 'neither withheld call wrote a row');
select is(pg_temp.self_req('5eed0000-0000-4000-8000-000000000004', '5eed0000-0000-4000-8003-000000000004'),
          pg_temp.neutral(), 'the web defaults (no scope, no ops) get the neutral reply');
select is((select count(*)::int from pg_temp.notices n
           where n.kind = 'access_request' and n.board_id = '5eed0000-0000-4000-8003-000000000004'),
          2, 'and DO record — the withheld calls above were the checks blocking');

select * from finish();
rollback;
