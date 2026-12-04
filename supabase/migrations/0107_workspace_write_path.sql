-- 0107: single write path for statuses, profiles, tags, teams and the
-- workspace surface (card #132, ADR-5 part 4).
--
-- The web server fns in src/lib/status.ts, profile.ts, tags.ts,
-- teams.ts and workspaces.ts now call the same per-op functions the
-- MCP ops run (web: supabase.rpc under the caller's JWT;
-- mcp_caller_ok pins the acting user to the JWT subject). Web calls
-- leave p_scope/p_ws_ops at their defaults (unrestricted — RLS is the
-- gate) and carry no agent provenance.
--
-- Ops that had no MCP tool yet are added here so each behaviour exists
-- once for both surfaces (the MCP tools for them come later, if ever):
--   * mcp_save_status_preset / mcp_delete_status_preset /
--     mcp_set_work_hours — the status surface's other three writes.
--   * mcp_set_team_member_role — update-only semantics (the web's
--     role change never inserts; add_team_member's upsert does).
--   * mcp_delete_team / mcp_reinstate_team / mcp_set_board_team_access
--     — decommission, reinstate and the team-flavor board grant
--     (edit/view/clear, with the gaining/losing notifications).
--   * mcp_update_workspace / mcp_delete_workspace / mcp_revoke_invite /
--     mcp_update_member_role / mcp_leave_workspace / mcp_remove_member /
--     mcp_set_board_access — the workspace settings and member surface.
--
-- Web-only keys ride p_arg exactly like client_op did in 0103: the MCP
-- tool schemas are additionalProperties: false, so agents can never
-- send them and their behaviour is unchanged. They are:
--   * set_status 'minutes' — the web's self-clearing window.
--   * update_me 'allow_empty' — the web's profile form may clear the
--     display name (the app falls back to the email); agents keep the
--     non-empty refusal.
--   * rename_tag 'description' — the web's tag editor also sets the
--     description.
--
-- Every recreated function is rebuilt from its LATEST definition
-- (mcp_set_status: 0097; mcp_update_me: 0097; mcp_rename_tag: 0097;
-- mcp_create_team/mcp_update_team: 0097; mcp_add_team_member: 0097;
-- mcp_remove_team_member: 0097; mcp_invite_member: 0099;
-- mcp_create_workspace: 0100) and errors go through public.orb_raise.

-- ── mcp_set_status: latest definition 0097_error_catalogue.sql ────────────
-- + the web's 'minutes' key (the status's self-clearing window): a
--   present key always sets clear_at (now + minutes when positive,
--   NULL otherwise) exactly like the web writer; an ABSENT key leaves
--   the row's clear_at untouched, so agent calls change nothing.
-- + label: NULL when absent/empty (the web writer stores null; the
--   old op stored '').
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
          case when p_arg ? 'minutes' and coalesce((p_arg->>'minutes')::int, 0) > 0
               then now() + make_interval(mins => (p_arg->>'minutes')::int) end,
          now())
  on conflict (user_id) do update set
    emoji = excluded.emoji,
    label = excluded.label,
    dnd = excluded.dnd,
    -- The web always sends 'minutes' (a full status write); agents
    -- never do, so their pending expiry survives a re-set.
    clear_at = case when p_arg ? 'minutes' then excluded.clear_at
                    else public.user_status.clear_at end,
    updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'emoji', nullif(p_arg->>'emoji', ''),
    'label', nullif(left(coalesce(p_arg->>'label', ''), 60), ''),
    'dnd', coalesce((p_arg->>'dnd')::boolean, false)));

end;
$$;

-- ── mcp_save_status_preset: NEW (no MCP tool yet) ─────────────────────────
-- The web's saveStatusPreset as one atomic write: the matching preset
-- (same emoji AND label) is replaced, the new one lands at the end,
-- the list keeps its first 8 (the app's cap).
create or replace function public.mcp_save_status_preset(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_emoji text := p_arg->>'emoji';
  v_label text := left(p_arg->>'label', 60);
  v_dnd boolean := coalesce((p_arg->>'dnd')::boolean, false);
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_op_ok(p_ws_ops, 'save_status_preset', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  insert into public.user_status (user_id, presets, updated_at)
  values (p_user_id, jsonb_build_array(jsonb_build_object(
            'emoji', v_emoji, 'label', v_label, 'dnd', v_dnd)), now())
  on conflict (user_id) do update set
    presets = jsonb_path_query_array(
      coalesce((
        select jsonb_agg(elem order by ord)
        from jsonb_array_elements(public.user_status.presets) with ordinality as t(elem, ord)
        where not ((elem->'emoji') is not distinct from to_jsonb(v_emoji)
                  and (elem->'label') is not distinct from to_jsonb(v_label))
      ), '[]'::jsonb)
      || jsonb_build_object('emoji', v_emoji, 'label', v_label, 'dnd', v_dnd),
      '$[0 to 7]'),
    updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('presets',
    (select presets from public.user_status where user_id = p_user_id)));

end;
$$;

-- ── mcp_delete_status_preset: NEW (no MCP tool yet) ───────────────────────
-- The web's deleteStatusPreset: drop the preset at the zero-based
-- index; everything else keeps its order.
create or replace function public.mcp_delete_status_preset(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_op_ok(p_ws_ops, 'delete_status_preset', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg->>'index' !~ '^[0-9]+$' then
    perform public.orb_raise('VALIDATION', 'invalid preset index');
  end if;
  insert into public.user_status (user_id, presets, updated_at)
  values (p_user_id, '[]'::jsonb, now())
  on conflict (user_id) do update set
    presets = coalesce((
      select jsonb_agg(elem order by ord)
      from jsonb_array_elements(public.user_status.presets) with ordinality as t(elem, ord)
      where ord::int <> (p_arg->>'index')::int + 1
    ), '[]'::jsonb),
    updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('presets',
    (select presets from public.user_status where user_id = p_user_id)));

end;
$$;

-- ── mcp_set_work_hours: NEW (no MCP tool yet) ─────────────────────────────
-- The web's setWorkHours: '09:00'-style strings, null clears them, and
-- absent workdays keeps the Mon–Fri default (the app's fallback).
create or replace function public.mcp_set_work_hours(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_days int[];
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_op_ok(p_ws_ops, 'set_work_hours', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'workdays' and jsonb_typeof(p_arg->'workdays') = 'array' then
    select coalesce(array_agg(x::int order by ord), '{}'::int[])
      into v_days
      from jsonb_array_elements_text(p_arg->'workdays') with ordinality as t(x, ord)
      where x ~ '^[0-9]+$';
  end if;
  insert into public.user_status (user_id, work_start, work_end, workdays, updated_at)
  values (p_user_id,
          case when p_arg ? 'start' then nullif(p_arg->>'start', '') end,
          case when p_arg ? 'end' then nullif(p_arg->>'end', '') end,
          coalesce(v_days, '{1,2,3,4,5}'),
          now())
  on conflict (user_id) do update set
    work_start = excluded.work_start,
    work_end = excluded.work_end,
    workdays = excluded.workdays,
    updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'work_start', (select work_start from public.user_status where user_id = p_user_id),
    'work_end', (select work_end from public.user_status where user_id = p_user_id),
    'workdays', (select to_jsonb(workdays) from public.user_status where user_id = p_user_id)));

end;
$$;

-- ── mcp_update_me: latest definition 0097_error_catalogue.sql ─────────────
-- + the web's 'allow_empty' key: the app's profile form may clear the
--   display name (the UI falls back to the email); agents keep the
--   non-empty refusal (their schema can never send the key).
create or replace function public.mcp_update_me(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'update_me', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  -- The app's profile edit: display name only (avatar is a file upload).
  if p_arg ? 'display_name' then
    if nullif(btrim(p_arg->>'display_name'), '') is null
       and p_arg->>'allow_empty' is distinct from 'true' then
      perform public.orb_raise('VALIDATION', 'display name cannot be empty');
    end if;
    update public.profiles set display_name = left(btrim(p_arg->>'display_name'), 80)
    where id = p_user_id;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('display_name', (select display_name from public.profiles where id = p_user_id)));

end;
$$;

-- ── mcp_rename_tag: latest definition 0097_error_catalogue.sql ─────────────
-- + the web's 'description' key (the tag editor sets both): max 500
--   on the RAW value (the app's check), stored trimmed; empty clears.
--   The result also carries the description so the web wrapper can
--   return the edited tag.
create or replace function public.mcp_rename_tag(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'tag_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'rename_tag', (select t.workspace_id from public.tags t where t.id = (p_arg->>'tag_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Owners/admins only (tags_update_admin policy). The refusal checks
  -- the TRIMMED name: a whitespace-only rename must fail with the
  -- catalogue error, not the raw check constraint behind it.
  if nullif(left(btrim(p_arg->>'name'), 24), '') is null then
    perform public.orb_raise('VALIDATION', 'tag name cannot be empty', jsonb_build_object('entity', 'tag'));
  end if;
  if p_arg ? 'description' and length(p_arg->>'description') > 500 then
    perform public.orb_raise('VALIDATION', 'tag description is too long (max 500 characters)', jsonb_build_object('entity', 'tag'));
  end if;
  update public.tags set name = lower(left(btrim(p_arg->>'name'), 24))
  where id = (p_arg->>'tag_id')::uuid;
  if not found then perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag')); end if;
  if p_arg ? 'description' then
    update public.tags set description = left(btrim(p_arg->>'description'), 500)
    where id = (p_arg->>'tag_id')::uuid;
    if not found then perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag')); end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'tag_id', (p_arg->>'tag_id')::uuid,
    'name', lower(left(btrim(p_arg->>'name'), 24)),
    'description', coalesce((select t.description from public.tags t where t.id = (p_arg->>'tag_id')::uuid), '')));

end;
$$;

-- Grants: restated so the web path's legality never depends on an old
-- migration's loop (0084 set the originals).
revoke execute on function public.mcp_set_status(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_set_status(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_save_status_preset(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_save_status_preset(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_delete_status_preset(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_delete_status_preset(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_set_work_hours(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_set_work_hours(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_update_me(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_update_me(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_rename_tag(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_rename_tag(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
