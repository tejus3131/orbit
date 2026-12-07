-- 11: the error catalogue contract (card #120). Every per-op function
-- raises with errcode P0001, message 'ORB_<CODE>' and DETAIL = json
-- {"code","message","entity"?}: the code is the stable machine handle the
-- UI and the MCP tool results switch on, the free-text message survives
-- inside the detail so logs lose nothing (docs/standards/errors.md).
--
-- OUT_OF_SCOPE (outside this connection's scope) and FORBIDDEN (your
-- role cannot) are asserted as DISTINCT codes on the same op, with
-- positive controls proving each refusal is the boundary it claims.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(36);

-- Runs a query and captures what a caller actually receives: sqlstate,
-- message, and the DETAIL json orb_raise writes.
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
grant execute on function pg_temp.orb(text) to service_role, authenticated;

-- Fixtures (supabase/seed.sql):
--   Vic  5eed…8000-…04  member of A, VIEW on Roadmap
--   Mia  5eed…8000-…03  member of A+B, EDIT on Roadmap, EDIT on Beta
--   Roadmap    5eed…8003-…01 (200 cards; list 11 = Backlog, holds cards)
--   Beta board 5eed…8003-…0b (workspace B)

-- ── the orb_raise contract itself ──────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000004","role":"authenticated"}', true);

select is(pg_temp.orb($q$select public.orb_raise('PRECONDITION',
                 'the catalogue contract test message',
                 jsonb_build_object('entity','board'))$q$)->>'message',
          'ORB_PRECONDITION', 'orb_raise: the message is ORB_<CODE>');
select is(pg_temp.orb($q$select public.orb_raise('PRECONDITION',
                 'the catalogue contract test message',
                 jsonb_build_object('entity','board'))$q$)->>'sqlstate',
          'P0001', 'orb_raise: errcode is P0001');
select is(pg_temp.orb($q$select public.orb_raise('PRECONDITION',
                 'the catalogue contract test message',
                 jsonb_build_object('entity','board'))$q$)->'detail'->>'code',
          'PRECONDITION', 'orb_raise: the detail json carries the code');
select is(pg_temp.orb($q$select public.orb_raise('PRECONDITION',
                 'the catalogue contract test message',
                 jsonb_build_object('entity','board'))$q$)->'detail'->>'message',
          'the catalogue contract test message',
          'orb_raise: the free-text message travels in the detail');
select is(pg_temp.orb($q$select public.orb_raise('PRECONDITION',
                 'the catalogue contract test message',
                 jsonb_build_object('entity','board'))$q$)->'detail'->>'entity',
          'board', 'orb_raise: caller-supplied context rides in the detail');
select is(pg_temp.orb($q$select public.orb_raise('RATE_LIMITED', 'too many requests')$q$)->>'message',
          'ORB_RATE_LIMITED', 'RATE_LIMITED is a catalogue code (the edge function raises it)');
select is(pg_temp.orb($q$select public.orb_raise('CONFLICT', 'already exists')$q$)->>'message',
          'ORB_CONFLICT', 'CONFLICT is a catalogue code (reserved for state collisions)');

-- ── READ_ONLY: a viewer's write is refused before the insert ───────────
select is(public.mcp_write_code('5eed0000-0000-4000-8003-000000000001'::uuid),
          'READ_ONLY', 'mcp_write_code: VIEW access maps to READ_ONLY');
select is(pg_temp.orb($q$select public.mcp_create_card(
                 '5eed0000-0000-4000-8000-000000000004'::uuid,
                 jsonb_build_object('list_id','5eed0000-0000-4000-8004-000000000011','title','no'),
                 null, null)$q$)->>'message',
          'ORB_READ_ONLY', 'create_card as a viewer: READ_ONLY');
select is(pg_temp.orb($q$select public.mcp_create_card(
                 '5eed0000-0000-4000-8000-000000000004'::uuid,
                 jsonb_build_object('list_id','5eed0000-0000-4000-8004-000000000011','title','no'),
                 null, null)$q$)->'detail'->>'code',
          'READ_ONLY', 'create_card as a viewer: the detail code says READ_ONLY');
select is(pg_temp.orb($q$select public.mcp_create_card(
                 '5eed0000-0000-4000-8000-000000000004'::uuid,
                 jsonb_build_object('list_id','5eed0000-0000-4000-8004-000000000011','title','no'),
                 null, null)$q$)->'detail'->>'message',
          'Card: read-only — you only have VIEW access to this board. Reads work; create/update/move/delete do not. Ask a workspace owner or admin for edit access.',
          'create_card as a viewer: the 0053 message survives in the detail');

-- ── Mia: NOT_FOUND, VALIDATION, PRECONDITION on the real ops ───────────
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000003","role":"authenticated"}', true);

select is(public.mcp_write_code('5eed0000-0000-4000-8003-000000000001'::uuid),
          'NOT_FOUND', 'mcp_write_code: EDIT access maps to NOT_FOUND (a dropped write is a missing row)');
select is(pg_temp.orb($q$select public.mcp_get_board(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('board_id','11111111-1111-4111-8111-111111111111'),
                 null, null)$q$)->>'message',
          'ORB_NOT_FOUND', 'get_board on a random uuid: ORB_NOT_FOUND');
select is(pg_temp.orb($q$select public.mcp_get_board(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('board_id','11111111-1111-4111-8111-111111111111'),
                 null, null)$q$)->'detail'->>'code',
          'NOT_FOUND', 'get_board on a random uuid: the detail code says NOT_FOUND');
select is(pg_temp.orb($q$select public.mcp_get_board(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('board_id','11111111-1111-4111-8111-111111111111'),
                 null, null)$q$)->'detail'->>'message',
          'board not found or no access',
          'get_board on a random uuid: the old free text survives for the logs');
select is(pg_temp.orb($q$select public.mcp_get_board(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('board_id','11111111-1111-4111-8111-111111111111'),
                 null, null)$q$)->'detail'->>'entity',
          'board', 'get_board on a random uuid: the detail names the entity');
select is(pg_temp.orb($q$select public.delete_comment(
                 '11111111-1111-4111-8111-111111111111'::uuid)$q$)->>'message',
          'ORB_NOT_FOUND', 'the web write path (delete_comment) raises the same code shape');

select is(pg_temp.orb($q$select public.mcp_list_boards(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('cursor','not-a-cursor'), null, null)$q$)->>'message',
          'ORB_VALIDATION', 'a malformed cursor is VALIDATION');
select is(pg_temp.orb($q$select public.mcp_list_boards(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('cursor','not-a-cursor'), null, null)$q$)->'detail'->>'code',
          'VALIDATION', 'a malformed cursor: the detail code says VALIDATION');

select is(pg_temp.orb($q$select public.mcp_delete_list(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('list_id','5eed0000-0000-4000-8004-000000000011'),
                 null, null)$q$)->>'message',
          'ORB_PRECONDITION', 'deleting a list that still holds cards: PRECONDITION');
select is(pg_temp.orb($q$select public.mcp_delete_list(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('list_id','5eed0000-0000-4000-8004-000000000011'),
                 null, null)$q$)->'detail'->>'message',
          'this list still has open cards — move or resolve them first',
          'deleting a list that still has open cards: the detail keeps the 0053 message');

-- #268: delete_board retires, and the PRECONDITION is the retire one —
-- open cards. The right is the delete tier (an editor like Mia is
-- refused before the precondition), so this leg runs as the owner.
select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(pg_temp.orb($q$select public.mcp_delete_board(
                 '5eed0000-0000-4000-8000-000000000001'::uuid,
                 jsonb_build_object('board_id','5eed0000-0000-4000-8003-000000000001'),
                 null, null)$q$)->>'message',
          'ORB_PRECONDITION', 'retiring a board that still has open cards: PRECONDITION');
select is(pg_temp.orb($q$select public.mcp_delete_board(
                 '5eed0000-0000-4000-8000-000000000001'::uuid,
                 jsonb_build_object('board_id','5eed0000-0000-4000-8003-000000000001'),
                 null, null)$q$)->'detail'->>'message',
          'this board still has open cards — resolve them first',
          'retiring a board that still has open cards: the detail says what to do');
select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000003","role":"authenticated"}', true);

select is(pg_temp.orb($q$select public.mcp_delete_card(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('card_id','5eed0000-0000-4000-8005-000000001001'),
                 null, null)$q$)->>'message',
          'ORB_PRECONDITION', 'delete_card is always a PRECONDITION refusal (the time capsule)');
select is(pg_temp.orb($q$select public.mcp_delete_card(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('card_id','5eed0000-0000-4000-8005-000000001001'),
                 null, null)$q$)->'detail'->>'message',
          'cards cannot be deleted — resolve them instead (resolve_card)',
          'delete_card: the detail points at resolve_card');

-- ── FORBIDDEN: the caller guard and the role gate ──────────────────────
select is(pg_temp.orb($q$select public.mcp_list_boards(
                 '5eed0000-0000-4000-8000-000000000002'::uuid,
                 '{}'::jsonb, null, null)$q$)->>'message',
          'ORB_FORBIDDEN', 'acting as someone else (caller guard): ORB_FORBIDDEN');
select is(pg_temp.orb($q$select public.mcp_list_boards(
                 '5eed0000-0000-4000-8000-000000000002'::uuid,
                 '{}'::jsonb, null, null)$q$)->'detail'->>'code',
          'FORBIDDEN', 'the caller guard: the detail code says FORBIDDEN');
select is(pg_temp.orb($q$select public.mcp_list_pending_invites(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('workspace_id','5eed0000-0000-4000-8001-00000000000a'),
                 null, null)$q$)->>'message',
          'ORB_FORBIDDEN', 'a plain member calling an owners/admins op: ORB_FORBIDDEN');
select is(pg_temp.orb($q$select public.mcp_list_pending_invites(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('workspace_id','5eed0000-0000-4000-8001-00000000000a'),
                 null, null)$q$)->'detail'->>'code',
          'FORBIDDEN', 'the role gate: the detail code says FORBIDDEN');

-- Positive control: the same actor, unrestricted, reads Beta fine —
-- the refusals above are what the codes claim, not RLS noise.
select is(pg_temp.orb($q$select public.mcp_get_board(
                 '5eed0000-0000-4000-8000-000000000003'::uuid,
                 jsonb_build_object('board_id','5eed0000-0000-4000-8003-00000000000b'),
                 null, null)$q$)->>'ok',
          'true', 'control: Mia (unrestricted) CAN read the workspace-B board');

-- ── OUT_OF_SCOPE: the connection's boundary, distinct from FORBIDDEN ──
-- (mcp_exec sets role 'authenticated' for the rest of the transaction on
-- success — re-assert service_role before every dispatcher call.)
set local role service_role;
select is(pg_temp.orb($q$select public.mcp_exec(
                 '5eed0000-0000-4000-8000-000000000003'::uuid, 'get_board',
                 jsonb_build_object('board_id','5eed0000-0000-4000-8003-00000000000b'),
                 array['5eed0000-0000-4000-8001-00000000000a'::uuid], null, null)$q$)->>'message',
          'ORB_OUT_OF_SCOPE', 'an A-scoped connection reading workspace B: ORB_OUT_OF_SCOPE (not FORBIDDEN)');
select is(pg_temp.orb($q$select public.mcp_exec(
                 '5eed0000-0000-4000-8000-000000000003'::uuid, 'get_board',
                 jsonb_build_object('board_id','5eed0000-0000-4000-8003-00000000000b'),
                 array['5eed0000-0000-4000-8001-00000000000a'::uuid], null, null)$q$)->'detail'->>'code',
          'OUT_OF_SCOPE', 'the scoped refusal: the detail code says OUT_OF_SCOPE');
set local role service_role;
select is(pg_temp.orb($q$select public.mcp_exec(
                 '5eed0000-0000-4000-8000-000000000003'::uuid, 'get_board',
                 jsonb_build_object('board_id','5eed0000-0000-4000-8003-000000000001'),
                 array['5eed0000-0000-4000-8001-00000000000a'::uuid], null, null)$q$)->>'ok',
          'true', 'control: the same A-scoped connection reads the in-scope board');
set local role service_role;
select is(pg_temp.orb($q$select public.mcp_exec(
                 '5eed0000-0000-4000-8000-000000000003'::uuid, 'zzz_bogus',
                 '{}'::jsonb, null, null, null)$q$)->>'message',
          'ORB_VALIDATION', 'an unknown op is VALIDATION');
select is(pg_temp.orb($q$select public.mcp_exec(
                 '5eed0000-0000-4000-8000-000000000003'::uuid, 'zzz_bogus',
                 '{}'::jsonb, null, null, null)$q$)->'detail'->>'op',
          'zzz_bogus', 'the unknown-op detail names the op');

-- ── the orb_raise grant surface ────────────────────────────────────────
reset role;
set local role anon;
select throws_ok(
  $$select public.orb_raise('NOT_FOUND', 'x')$$,
  '42501', null, 'anon cannot execute orb_raise');
reset role;

select * from finish();
rollback;
