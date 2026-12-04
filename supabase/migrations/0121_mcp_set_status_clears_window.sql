-- 0121_mcp_set_status_clears_window.sql — card #225 (set_status clear_at drift).
--
-- mcp_set_status never touched clear_at unless the caller sent the web's
-- 'minutes' key — which the MCP tool schema does not even declare. So an
-- agent re-setting a status whose self-clearing window had already
-- expired left the stale clear_at in place, and every surface that
-- honours the window (profile, push) kept reading the new status as
-- expired.
--
-- The fix is the web's own semantics, stated once: a set_status call is
-- a FULL status write. The web writer (src/lib/status.ts setStatus)
-- always sends the minutes key — null for "until removed" — so the op
-- settles the window on every write: now + minutes when positive, NULL
-- otherwise. An agent call without minutes is that same null write: the
-- new status stands until removed or re-set, never haunted by an
-- expired window. The tool schema gains `minutes` so an agent can arm
-- the same window the web's picker arms (30 min … 4 hours).
--
-- Web behaviour is unchanged: it always sends the key, so the removed
-- "absent key keeps the old window" branch was unreachable for it (the
-- only other caller).

create or replace function public.mcp_set_status(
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
  if not public.mcp_op_ok(p_ws_ops, 'set_status', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  insert into public.user_status (user_id, emoji, label, dnd, clear_at, updated_at)
  values (p_user_id, nullif(p_arg->>'emoji', ''),
          nullif(left(coalesce(p_arg->>'label', ''), 60), ''),
          coalesce((p_arg->>'dnd')::boolean, false),
          -- Full write (the web's semantics): every call settles the
          -- self-clearing window — now + minutes when positive, NULL
          -- ("until removed") otherwise — so a re-set after an expired
          -- window revives the status instead of leaving it expired.
          case when coalesce((p_arg->>'minutes')::int, 0) > 0
               then now() + make_interval(mins => (p_arg->>'minutes')::int) end,
          now())
  on conflict (user_id) do update set
    emoji = excluded.emoji,
    label = excluded.label,
    dnd = excluded.dnd,
    clear_at = excluded.clear_at,
    updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'emoji', nullif(p_arg->>'emoji', ''),
    'label', nullif(left(coalesce(p_arg->>'label', ''), 60), ''),
    'dnd', coalesce((p_arg->>'dnd')::boolean, false)));

end;
$$;

revoke execute on function public.mcp_set_status(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_set_status(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
