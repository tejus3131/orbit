-- 0123_mcp_mark_notification_scope.sql — card #225 (notification scope).
--
-- mark_notification_read / mark_notification_unread took a notification
-- id and filtered only on user_id — a workspace-scoped connection could
-- mark (read or unread) a notification its scope never granted, one the
-- neighboring notification ops keep out of reach: list_notifications
-- and mark_all_notifications_read both gate their rows on the
-- connection's scope AND per-workspace op grant. The two single-mark
-- ops now carry the same predicate, so an out-of-scope id reads as
-- NOT_FOUND — the same "a missing row must say so" shape the update
-- already answers for a foreign or nonexistent id. A legacy (unscoped)
-- connection keeps its unrestricted reach; the web path (p_scope NULL,
-- the caller's own JWT) is untouched — RLS is its only gate.

create or replace function public.mcp_mark_notification_read(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'mark_notification_read', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  update public.notifications n set seen_at = now()
  where n.id = (p_arg->>'notification_id')::uuid and n.user_id = p_user_id
    and (p_scope is null or exists (
      select 1 from public.boards b
      where b.id = n.board_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'mark_notification_read', b.workspace_id)));
  if not found then perform public.orb_raise('NOT_FOUND', 'notification not found', jsonb_build_object('entity', 'notification')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('notification_id', (p_arg->>'notification_id')::uuid, 'seen', true));

end;
$$;

create or replace function public.mcp_mark_notification_unread(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'mark_notification_unread', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  update public.notifications n set seen_at = null
  where n.id = (p_arg->>'notification_id')::uuid and n.user_id = p_user_id
    and (p_scope is null or exists (
      select 1 from public.boards b
      where b.id = n.board_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'mark_notification_unread', b.workspace_id)));
  if not found then perform public.orb_raise('NOT_FOUND', 'notification not found', jsonb_build_object('entity', 'notification')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('notification_id', (p_arg->>'notification_id')::uuid, 'seen', false));

end;
$$;

revoke execute on function public.mcp_mark_notification_read(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_mark_notification_read(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_mark_notification_unread(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_mark_notification_unread(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
