-- 0109: the 403 page's "Request access" (card #119) — the SELF-request
-- the existing access flow cannot serve. mcp_request_board_access (and
-- the web wrapper around it, src/lib/access.ts) reads the board row
-- under board RLS (boards_select_member needs user_board_access), so a
-- caller who cannot see the board cannot even ask for it: the op answers
-- NOT_FOUND for exactly the person the 403 page is for.
--
-- self_request_board_access is the narrow bridge: a SECURITY DEFINER
-- function so the board row is readable for the one purpose of routing
-- the ask, with the requester pinned to the JWT subject. The security
-- contract (each rule has a test in 23_self_access_request.test.sql):
--
--   * The acting user is always the JWT subject (public.mcp_caller_ok)
--     — the caller can only ever ask for THEMSELVES.
--   * The reply is IDENTICAL whether the board does not exist, the
--     caller has nothing to do with its workspace, or the request was
--     recorded: one neutral {ok, data:{requested:true}} shape, no
--     board/workspace ids or names, no counts, no error oracle. The
--     function is deliberately the one surface that cannot be used to
--     probe which boards exist.
--   * Recording is conservative: only members of the board's workspace
--     create a request. Everyone else gets the same neutral reply and
--     nothing is written — a stranger must not be able to spam another
--     workspace's admins by guessing board ids.
--   * A pending (board, subject) request sends nothing new — the same
--     dedupe the op runs (0090), inlined here because
--     access_request_pending() only answers for boards the CALLER can
--     already see, which is never this caller's case.
--   * The function never grants access. It only writes access_request
--     notifications to the workspace owners/admins (minus the caller),
--     resolved by the existing resolve_access_request op.
--
-- The op-shaped signature (p_user_id, p_arg, p_scope, p_ws_ops) keeps
-- the per-op contract (ADR-5): a web call passes the defaults and RLS
-- plus the membership check is the gate, and IF an MCP tool is ever
-- wired to it, mcp_scope_ok / mcp_op_ok already apply — with the op
-- name of request_board_access, the same capability family. A withheld
-- connection gets the same NEUTRAL reply (not OUT_OF_SCOPE): an error
-- would confirm the board exists. The existing MCP request_board_access
-- tool does NOT move to this function — it asks for mentioned users and
-- teams on a board its caller can see, a different flow; its name and
-- schema stay as they are.

create or replace function public.self_request_board_access(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null::jsonb
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_ws uuid;
  -- The one reply, shared by every path so it cannot leak which one
  -- ran (existence, membership, dedupe, recording — all identical).
  v_reply jsonb := jsonb_build_object('ok', true, 'data', jsonb_build_object('requested', true));
begin
  -- The per-op contract (ADR-5): the acting user must be the JWT
  -- subject — the requester is always the caller, never an argument.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- A malformed id is just "a board that does not exist": never a cast
  -- error (that would break the neutral contract), never a probe.
  if coalesce(p_arg->>'board_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return v_reply;
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  -- SECURITY DEFINER: the one read board RLS would deny. Not found or a
  -- legacy pre-workspace row → the same neutral reply.
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if v_ws is null then
    return v_reply;
  end if;
  -- Conservative recording: only members of the board's workspace may
  -- create a request (the 403 viewer the page is for). Anyone else gets
  -- the same neutral reply and nothing is written.
  if not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws and wm.user_id = p_user_id
  ) then
    return v_reply;
  end if;
  -- The per-op scope/op checks (mcp_exec meanings), for the day an MCP
  -- tool reaches this function. Failure stays silent: the neutral reply
  -- reveals nothing, where OUT_OF_SCOPE would confirm the board exists.
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'request_board_access', v_ws) then
    return v_reply;
  end if;
  -- The op's dedupe (0090), inlined: a pending (board, subject) request
  -- sends nothing new. access_request_pending() cannot be reused here —
  -- it answers only for boards the caller can already see.
  if exists (
    select 1 from public.notifications n
    where n.kind = 'access_request'
      and n.board_id = v_board_id
      and n.seen_at is null
      and n.subject_id = p_user_id
  ) then
    return v_reply;
  end if;
  -- The ask, the same insert the request_board_access op runs (0103)
  -- with the caller as both actor and subject: every workspace
  -- owner/admin except the caller gets one access_request row. No
  -- access is granted here — resolve_access_request does that.
  insert into public.notifications (user_id, kind, board_id, actor_id, subject_id, body)
  select wm.user_id, 'access_request', v_board_id, p_user_id, p_user_id, null
  from public.workspace_members wm
  where wm.workspace_id = v_ws
    and wm.role in ('owner', 'admin')
    and wm.user_id <> p_user_id;
  return v_reply;
end;
$$;

revoke execute on function public.self_request_board_access(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.self_request_board_access(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
