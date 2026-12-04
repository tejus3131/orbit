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

-- ── teams (web: src/lib/teams.ts) ──────────────────────────────────────────

-- ── mcp_create_team: latest definition 0097_error_catalogue.sql ──────────
-- + the web writer's name rules: trimmed, max 60, empty refused (the
--   old op inserted ''/whitespace and tripped the raw check constraint).
--   An ABSENT name keeps the 'New team' default (the tool's behaviour).
-- + description capped at 500 (the web writer's slice; the old op had
--   no cap at all).
create or replace function public.mcp_create_team(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_ws uuid;
  v_new_id uuid;
  v_name text := nullif(btrim(coalesce(p_arg->>'name', 'New team')), '');
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'create_team', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_workspace_role(v_ws) not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'workspace owners/admins only', jsonb_build_object('entity', 'workspace'));
  end if;
  if p_arg ? 'name' and v_name is null then
    perform public.orb_raise('VALIDATION', 'team name cannot be empty', jsonb_build_object('entity', 'team'));
  end if;
  insert into public.teams (workspace_id, name, description)
  values (v_ws, left(coalesce(v_name, 'New team'), 60),
          left(coalesce(p_arg->>'description', ''), 500))
  returning id into v_new_id;
  -- The app's rule: workspace owners manage every team through their
  -- workspace powers and are NOT members by default; anyone else
  -- founds the team as its admin.
  if not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws and wm.user_id = p_user_id and wm.role = 'owner'
  ) then
    insert into public.team_members (team_id, user_id, role)
    values (v_new_id, p_user_id, 'admin');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('team_id', v_new_id));

end;
$$;

-- ── mcp_update_team: latest definition 0097_error_catalogue.sql ──────────
-- + the web writer's name rule: trimmed before the empty check (a
--   whitespace-only rename used to slip through onto the row).
create or replace function public.mcp_update_team(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_new_id uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_new_id := (p_arg->>'team_id')::uuid;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_new_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_team', (select t.workspace_id from public.teams t where t.id = v_new_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'name' then
    if nullif(btrim(p_arg->>'name'), '') is null then
      perform public.orb_raise('VALIDATION', 'team name cannot be empty', jsonb_build_object('entity', 'team'));
    end if;
    update public.teams set name = left(btrim(p_arg->>'name'), 60) where id = v_new_id;
    if not found then perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team')); end if;
  end if;
  if p_arg ? 'description' then
    update public.teams set description = left(p_arg->>'description', 500) where id = v_new_id;
    if not found then perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team')); end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('team_id', v_new_id) || coalesce((select jsonb_build_object('name', t.name, 'description', t.description) from public.teams t where t.id = v_new_id), '{}'::jsonb));

end;
$$;

-- ── mcp_add_team_member: latest definition 0097_error_catalogue.sql ──────
-- + the web writer's two gates, so the web wrapper can drop them: the
--   team must exist (NOT_FOUND, the friendly 'Team not found') and the
--   person must belong to the team's workspace (the app's
--   'That person is not a workspace member').
-- + the 'team_added' notification rides along (the old TS writer
--   inserted it after the upsert; now it lands in the same
--   transaction) and the op result carries it for the web push fan-out.
create or replace function public.mcp_add_team_member(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_team uuid := (p_arg->>'team_id')::uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not exists (select 1 from public.teams t where t.id = v_team) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_team))
       or not public.mcp_op_ok(p_ws_ops, 'add_team_member', (select t.workspace_id from public.teams t where t.id = v_team)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The person must belong to the workspace (the app's rule; the RLS
  -- policies only check the CALLER, not the subject).
  if not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = (select t.workspace_id from public.teams t where t.id = v_team)
      and wm.user_id = v_user
  ) then
    perform public.orb_raise('VALIDATION', 'that person is not a workspace member', jsonb_build_object('entity', 'member'));
  end if;
  insert into public.team_members (team_id, user_id, role)
  values (v_team, v_user,
          case when p_arg->>'role' = 'admin' then 'admin' else 'member' end)
  on conflict (team_id, user_id) do update set role = excluded.role;
  -- The person learns they're on the team (board-less row: the
  -- notifications insert policy allows any signed-in writer).
  insert into public.notifications (user_id, kind, actor_id, subject_team_id)
  values (v_user, 'team_added', p_user_id, v_team);
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('team_id', v_team, 'user_id', v_user,
                               'role', case when p_arg->>'role' = 'admin' then 'admin' else 'member' end),
    -- The row this op just inserted (web push fan-out; the edge
    -- function only serialises "data", so agents never see this).
    'notifications', jsonb_build_array(jsonb_build_object(
      'user_id', v_user, 'kind', 'team_added', 'card_id', null, 'board_id', null,
      'actor_id', p_user_id, 'subject_id', null, 'subject_team_id', v_team, 'body', null)));

end;
$$;

-- ── mcp_remove_team_member: latest definition 0097_error_catalogue.sql ───
-- + the 'team_removed' notification rides along, and the op result
--   carries it for the web push fan-out.
create or replace function public.mcp_remove_team_member(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_team uuid := (p_arg->>'team_id')::uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_team))
       or not public.mcp_op_ok(p_ws_ops, 'remove_team_member', (select t.workspace_id from public.teams t where t.id = v_team)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  delete from public.team_members
  where team_id = v_team and user_id = v_user;
  if not found then perform public.orb_raise('NOT_FOUND', 'member not found or no access', jsonb_build_object('entity', 'member')); end if;
  -- The person learns they're off the team.
  insert into public.notifications (user_id, kind, actor_id, subject_team_id)
  values (v_user, 'team_removed', p_user_id, v_team);
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('team_id', v_team, 'user_id', v_user, 'removed', true),
    'notifications', jsonb_build_array(jsonb_build_object(
      'user_id', v_user, 'kind', 'team_removed', 'card_id', null, 'board_id', null,
      'actor_id', p_user_id, 'subject_id', null, 'subject_team_id', v_team, 'body', null)));

end;
$$;

-- ── mcp_set_team_member_role: NEW (no MCP tool yet) ────────────────────────
-- The web's setTeamMemberRole with update-only semantics: the app's
-- role change never inserts (add_team_member's upsert does), and a
-- blocked or missing row was a silent no-op there — the op keeps that
-- (no NOT_FOUND) and reports what happened instead.
create or replace function public.mcp_set_team_member_role(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_team uuid := (p_arg->>'team_id')::uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
  v_role text := case when p_arg->>'role' = 'admin' then 'admin' else 'member' end;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_team))
       or not public.mcp_op_ok(p_ws_ops, 'set_team_member_role', (select t.workspace_id from public.teams t where t.id = v_team)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  update public.team_members set role = v_role
  where team_id = v_team and user_id = v_user;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'team_id', v_team, 'user_id', v_user, 'role', v_role, 'updated', found));

end;
$$;

-- ── mcp_delete_team: NEW (no MCP tool yet) ─────────────────────────────────
-- The web's deleteTeam: decommission, not destruction. Deletion safety
-- (0068): a team holding members refuses — the count rides the error
-- detail so the wrapper can phrase it the old friendly way. Members
-- can't exist at that point, but the board grants go so a reinstate
-- starts fresh.
create or replace function public.mcp_delete_team(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_team uuid := (p_arg->>'team_id')::uuid;
  v_members int;
  v_deactivated boolean := false;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not exists (select 1 from public.teams t where t.id = v_team) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_team))
       or not public.mcp_op_ok(p_ws_ops, 'delete_team', (select t.workspace_id from public.teams t where t.id = v_team)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The web gate: workspace owners/admins only (the RLS update policy
  -- would also let a team admin decommission their own team — the app
  -- never offered that).
  if public.user_workspace_role((select t.workspace_id from public.teams t where t.id = v_team)) not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'workspace owners/admins only', jsonb_build_object('entity', 'workspace'));
  end if;
  select count(*) into v_members from public.team_members where team_id = v_team;
  if v_members > 0 then
    perform public.orb_raise('PRECONDITION', 'this team still has members — remove them first (or deactivate the team once it is empty)',
                             jsonb_build_object('entity', 'team', 'members', v_members));
  end if;
  update public.teams set deactivated_at = now()
  where id = v_team and deactivated_at is null;
  -- Capture FOUND at the update: the grant strip below would clobber
  -- it (PL/pgSQL resets FOUND on every statement).
  v_deactivated := found;
  -- An already-decommissioned team is a no-op, like the app's writer.
  if v_deactivated then
    -- Fresh slate: no board grants survive a decommission.
    delete from public.board_team_access where team_id = v_team;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'team_id', v_team, 'deactivated', v_deactivated));

end;
$$;

-- ── mcp_reinstate_team: NEW (no MCP tool yet) ──────────────────────────────
-- The web's reinstateTeam: same id, same name — old @mentions link up
-- again; membership is granted fresh. An active team is a no-op.
create or replace function public.mcp_reinstate_team(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_team uuid := (p_arg->>'team_id')::uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not exists (select 1 from public.teams t where t.id = v_team) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_team))
       or not public.mcp_op_ok(p_ws_ops, 'reinstate_team', (select t.workspace_id from public.teams t where t.id = v_team)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_workspace_role((select t.workspace_id from public.teams t where t.id = v_team)) not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'workspace owners/admins only', jsonb_build_object('entity', 'workspace'));
  end if;
  update public.teams set deactivated_at = null
  where id = v_team and deactivated_at is not null;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'team_id', v_team, 'reinstated', found));

end;
$$;

-- ── mcp_set_board_team_access: NEW (no MCP tool yet) ───────────────────────
-- The web's setBoardTeamAccess: grant (edit/view) or clear (null) a
-- team's access to a board. The gaining/losing rule is the access-change
-- rule, team edition: members whose ONLY way in appears (grant) or
-- disappears (clear) are notified. The blocked set is computed with the
-- app's filterInaccessible logic: no per-user override, not the board
-- owner, not a workspace owner/admin, and no team grant reaches them.
create or replace function public.mcp_set_board_team_access(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board uuid := (p_arg->>'board_id')::uuid;
  v_team  uuid := (p_arg->>'team_id')::uuid;
  v_access text := case when p_arg->>'access' in ('edit', 'view') then p_arg->>'access' end;
  v_push jsonb := '[]'::jsonb;
  v_gaining uuid[];
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not exists (select 1 from public.boards b where b.id = v_board) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- The team must live in the board's workspace (the app's upsert
  -- relied on the FK; the op says it instead).
  if not exists (
    select 1 from public.teams t
    where t.id = v_team
      and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board)
  ) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board))
       or not public.mcp_op_ok(p_ws_ops, 'set_board_team_access', (select b.workspace_id from public.boards b where b.id = v_board)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Who is blocked, per member (the app's filterInaccessible): no
  -- per-user override, not the board owner, no workspace owner/admin
  -- powers of their own, and no team grant reaching them. Captured
  -- BEFORE the write for grants (the app computed gaining first), and
  -- re-read after the clear for the losing set.
  if v_access is null then
    -- Clear: who actually lost access? Members blocked once the row
    -- is gone.
    delete from public.board_team_access
    where board_id = v_board and team_id = v_team;
    begin
      insert into public.notifications (user_id, kind, board_id, actor_id)
      select tm.user_id, 'access_revoked', v_board, p_user_id
      from public.team_members tm
      where tm.team_id = v_team
        and not exists (select 1 from public.board_access ba
                        where ba.board_id = v_board and ba.user_id = tm.user_id)
        and tm.user_id is distinct from (select b.owner_id from public.boards b where b.id = v_board)
        and not exists (
          select 1 from public.workspace_members wm
          where wm.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board)
            and wm.user_id = tm.user_id and wm.role in ('owner', 'admin'))
        and not exists (
          select 1 from public.board_team_access bta
          join public.team_members tm2 on tm2.team_id = bta.team_id and tm2.user_id = tm.user_id
          where bta.board_id = v_board);
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', tm.user_id, 'kind', 'access_revoked', 'card_id', null,
        'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
        'subject_team_id', null, 'body', null) order by tm.user_id), '[]'::jsonb) into v_push
      from public.team_members tm
      where tm.team_id = v_team
        and not exists (select 1 from public.board_access ba
                        where ba.board_id = v_board and ba.user_id = tm.user_id)
        and tm.user_id is distinct from (select b.owner_id from public.boards b where b.id = v_board)
        and not exists (
          select 1 from public.workspace_members wm
          where wm.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board)
            and wm.user_id = tm.user_id and wm.role in ('owner', 'admin'))
        and not exists (
          select 1 from public.board_team_access bta
          join public.team_members tm2 on tm2.team_id = bta.team_id and tm2.user_id = tm.user_id
          where bta.board_id = v_board);
    exception when others then
      -- The old TS writer inserted these best-effort: a team admin
      -- clearing their own team's grant loses the RLS right to
      -- board-scoped rows mid-call. Keep the revoke, drop the
      -- notifications — the old catch-and-log, transactionally.
      v_push := '[]'::jsonb;
    end;
    return jsonb_build_object(
      'ok', true,
      'data', jsonb_build_object('board_id', v_board, 'team_id', v_team, 'access', null),
      'notifications', v_push);
  end if;
  -- Grant: the gaining set is captured BEFORE the row lands, with the
  -- team's current grant — if any — already counted, exactly like the
  -- app's writer (a re-grant notifies nobody).
  select coalesce(array_agg(tm.user_id), '{}'::uuid[]) into v_gaining
  from public.team_members tm
  where tm.team_id = v_team
    and not exists (select 1 from public.board_access ba
                    where ba.board_id = v_board and ba.user_id = tm.user_id)
    and tm.user_id is distinct from (select b.owner_id from public.boards b where b.id = v_board)
    and not exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board)
        and wm.user_id = tm.user_id and wm.role in ('owner', 'admin'))
    and not exists (
      select 1 from public.board_team_access bta
      join public.team_members tm2 on tm2.team_id = bta.team_id and tm2.user_id = tm.user_id
      where bta.board_id = v_board);
  insert into public.board_team_access (board_id, team_id, access)
  values (v_board, v_team, v_access)
  on conflict (board_id, team_id) do update set access = excluded.access;
  begin
    insert into public.notifications (user_id, kind, board_id, actor_id)
    select u, 'access_granted', v_board, p_user_id
    from unnest(v_gaining) as u;
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', u, 'kind', 'access_granted', 'card_id', null,
      'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
      'subject_team_id', null, 'body', null) order by u), '[]'::jsonb) into v_push
    from unnest(v_gaining) as u;
  exception when others then
    v_push := '[]'::jsonb;
  end;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('board_id', v_board, 'team_id', v_team, 'access', v_access),
    'notifications', v_push);

end;
$$;

-- Grants (teams): restated for the rebuilt ops, set for the new ones.
revoke execute on function public.mcp_create_team(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_team(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_update_team(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_update_team(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_add_team_member(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_add_team_member(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_remove_team_member(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_remove_team_member(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_set_team_member_role(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_set_team_member_role(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_delete_team(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_delete_team(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_reinstate_team(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_reinstate_team(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_set_board_team_access(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_set_board_team_access(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
