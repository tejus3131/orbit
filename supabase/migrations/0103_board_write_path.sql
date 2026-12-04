-- 0103: single write path for lists, boards and the access flow (card
-- #130, ADR-5 part 2).
--
-- The web server fns in src/lib/boards.ts (createBoard, updateBoard,
-- deleteBoard, createList, updateList, deleteList) and src/lib/access.ts
-- (grant/request/resolve, user + team flavors) now call the same per-op
-- functions the MCP ops run (web: supabase.rpc under the caller's JWT;
-- mcp_caller_ok pins the acting user to the JWT subject). Web calls
-- leave p_scope/p_ws_ops at their defaults (unrestricted — RLS is the
-- gate) and carry no agent provenance. This migration closes the gaps
-- the TS writer had that the SQL ops lacked, so the cutover keeps every
-- web behaviour:
--
--   * create_board: the client_op identity stamp, the description and
--     the app's empty-name refusal (cleanText) — agents keep their
--     'Untitled' default when the name key is absent.
--   * update_board / create_list / update_list: empty-name refusal +
--     btrim, exactly the app's cleanText contract.
--   * grant_board_access: the mention rows' body stays NULL when the
--     app passes none (the op used to coalesce to ''), and the op
--     returns its inserted rows so the web wrapper can web-push them
--     (insertNotifications pushed; MCP never did).
--   * request_board_access: same body fix + inserted-rows return.
--   * resolve_access_request: the app re-delivered the withheld
--     MENTIONS when a request was granted (per original asker + card,
--     credited to the asker) and gave each asker's access_provided row
--     that asker's card — the op did neither. mcp_dismiss_access_requests
--     now reports the (asker, card) pairs and resolve re-delivers, so
--     the mentioned person finally gets their mention on both paths.
--
-- Every recreated function is rebuilt from its LATEST definition
-- (0097_error_catalogue.sql; grant/request from 0090); errors go
-- through public.orb_raise. Safe-deletion preconditions (a list with
-- cards, a board with cards) live only in SQL now — the web wrapper's
-- duplicate TS pre-checks are gone.

-- ── mcp_create_board: latest definition 0097_error_catalogue.sql ────────────
-- + description, client_op, the app's empty-name refusal and btrim.
create or replace function public.mcp_create_board(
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
  v_name text;
  v_new_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if coalesce(nullif(p_arg->>'workspace_id', ''), '') = '' then
    select wm.workspace_id into v_ws
    from public.workspace_members wm
    where wm.user_id = p_user_id
      and public.mcp_scope_ok(p_scope, wm.workspace_id)
    order by wm.created_at
    limit 1;
  else
    v_ws := (p_arg->>'workspace_id')::uuid;
  end if;
  if v_ws is null then
    perform public.orb_raise('PRECONDITION', 'no workspace for this account', jsonb_build_object('entity', 'workspace'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'create_board', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The workspace's board-creation policy, same rule as the web UI.
  if not (
    public.user_workspace_role(v_ws) in ('owner', 'admin')
    or (select w.board_creation from public.workspaces w where w.id = v_ws) = 'everyone'
    or ((select w.board_creation from public.workspaces w where w.id = v_ws) = 'team_admins'
        and exists (
          select 1 from public.team_members tm
          join public.teams t on t.id = tm.team_id
          where t.workspace_id = v_ws
            and tm.user_id = p_user_id
            and tm.role = 'admin'))
  ) then
    perform public.orb_raise('FORBIDDEN', 'this workspace does not allow you to create boards', jsonb_build_object('entity', 'workspace'));
  end if;
  -- The web writer's cleanText contract: a present name is trimmed and
  -- must not be empty; an ABSENT name keeps the agent default.
  v_name := case when p_arg ? 'name' then left(btrim(coalesce(p_arg->>'name', '')), 80)
                 else 'Untitled' end;
  if p_arg ? 'name' and nullif(v_name, '') is null then
    perform public.orb_raise('VALIDATION', 'Board name cannot be empty');
  end if;

  insert into public.boards (name, workspace_id, owner_id, description, client_op)
  values (v_name, v_ws, p_user_id,
          left(coalesce(p_arg->>'description', ''), 4000),
          -- The web's provisional-create identity stamp (0012). Agents
          -- never send one (the tool schema is additionalProperties:
          -- false).
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  returning id into v_new_id;
  insert into public.lists (board_id, name, position)
  values (v_new_id, 'To do', 1), (v_new_id, 'In progress', 2), (v_new_id, 'Done', 3);
  perform public.log_event(p_user_id, 'board.created', 'board', v_new_id, v_new_id, null,
                           jsonb_build_object('name', v_name));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));

end;
$$;

-- ── mcp_update_board: latest definition 0097_error_catalogue.sql ────────────
-- + the app's empty-name refusal and btrim (cleanText).
create or replace function public.mcp_update_board(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_name text;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_board', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'name' then
    -- The web writer's cleanText contract: trimmed, never empty.
    v_name := left(btrim(coalesce(p_arg->>'name', '')), 80);
    if nullif(v_name, '') is null then
      perform public.orb_raise('VALIDATION', 'Board name cannot be empty');
    end if;
    update public.boards set name = v_name where id = v_board_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Board'), jsonb_build_object('entity', 'board')); end if;
    perform public.log_event(p_user_id, 'board.renamed', 'board', v_board_id, v_board_id, null,
                             jsonb_build_object('name', v_name));
  end if;
  if p_arg ? 'description' then
    update public.boards set description = left(p_arg->>'description', 4000) where id = v_board_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Board'), jsonb_build_object('entity', 'board')); end if;
  end if;
  -- Access delegation is gated like the app: workspace owners/admins only.
  if p_arg ? 'access_delegation' then
    if not exists (
      select 1 from public.boards b
      join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = p_user_id
      where b.id = v_board_id and wm.role in ('owner', 'admin')
    ) then
      perform public.orb_raise('FORBIDDEN', 'only workspace owners and admins can change who may grant board access', jsonb_build_object('entity', 'workspace'));
    end if;
    update public.boards set access_delegation = (p_arg->>'access_delegation')::boolean
    where id = v_board_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Board'), jsonb_build_object('entity', 'board')); end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_board_id) || coalesce((select jsonb_build_object('name', b.name, 'description', b.description, 'access_delegation', b.access_delegation) from public.boards b where b.id = v_board_id), '{}'::jsonb));

end;
$$;

-- ── mcp_create_list: latest definition 0097_error_catalogue.sql ──────────────
-- + the client_op stamp, the app's empty-name refusal and btrim.
create or replace function public.mcp_create_list(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_pos double precision;
  v_new_id uuid;
  v_name text;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'create_list', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- A board the caller cannot see used to die with an opaque RLS
  -- crash at the insert; view-only members got the same. Both get a
  -- precise error before the insert now.
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if public.user_board_access(v_board_id) = 'view' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list'));
  end if;
  -- The web writer's cleanText contract: a present name is trimmed and
  -- must not be empty; an ABSENT name keeps the agent default.
  v_name := case when p_arg ? 'name' then left(btrim(coalesce(p_arg->>'name', '')), 80)
                 else 'New list' end;
  if p_arg ? 'name' and nullif(v_name, '') is null then
    perform public.orb_raise('VALIDATION', 'List name cannot be empty');
  end if;
  -- Atomic append: same guarantee as cards, per board.
  v_pos := public.allocate_list_position(v_board_id);
  insert into public.lists (board_id, name, position, client_op)
  values (v_board_id, v_name, v_pos,
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  returning id into v_new_id;
  perform public.log_event(p_user_id, 'list.created', 'list', v_new_id, v_board_id, null,
                           jsonb_build_object('name', v_name));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_new_id));

end;
$$;

-- ── mcp_update_list: latest definition 0097_error_catalogue.sql ──────────────
-- + the app's empty-name refusal and btrim (cleanText).
create or replace function public.mcp_update_list(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_list_id uuid;
  v_board_id uuid;
  v_name text;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_list_id := (p_arg->>'list_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a NULL
  -- workspace and saw the permission error instead.
  if not exists (select 1 from public.lists l where l.id = v_list_id) then
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  select l.board_id into v_board_id from public.lists l where l.id = v_list_id;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_list', (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'name' then
    -- The web writer's cleanText contract: trimmed, never empty.
    v_name := left(btrim(coalesce(p_arg->>'name', '')), 80);
    if nullif(v_name, '') is null then
      perform public.orb_raise('VALIDATION', 'List name cannot be empty');
    end if;
    update public.lists set name = v_name where id = v_list_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list')); end if;
  end if;
  if p_arg ? 'description' then
    update public.lists set description = left(p_arg->>'description', 2000) where id = v_list_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list')); end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_list_id) || coalesce((select jsonb_build_object('name', l.name, 'description', l.description) from public.lists l where l.id = v_list_id), '{}'::jsonb));

end;
$$;

-- ── mcp_grant_board_access: latest definition 0097_error_catalogue.sql ──────
-- + the mention body stays NULL when the app passes none (it used to
--   coalesce to ''), and the inserted rows ride the result so the web
--   wrapper can web-push them (the edge function only serialises
--   "data", so agents never see the key).
create or replace function public.mcp_grant_board_access(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_body text;
  v_push jsonb := '[]'::jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'grant_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The gate mirrors the board_access INSERT policy exactly (the app
  -- relies on it; the old op gate was looser, which let a viewer on a
  -- delegation-enabled board pass the check, fail the insert
  -- silently, and still send the 'granted' notifications — spoof).
  if not (
    public.user_is_workspace_admin_of_board(v_board_id)
    or (coalesce((select b.access_delegation from public.boards b where b.id = v_board_id), false)
        and public.user_board_access(v_board_id) = 'edit')
    or public.user_is_team_admin_on_board(v_board_id)
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board (needs the board''s access delegation setting with edit access, or a workspace owner/admin)', jsonb_build_object('entity', 'workspace'));
  end if;
  -- The app's body contract: null when it passes none (the withheld
  -- mention re-delivery carries the comment text only when there is one).
  v_body := case when p_arg ? 'body' then left(p_arg->>'body', 200) end;
  -- Valid subjects only: strict uuids that exist. A bogus id must
  -- never kill the op with a raw FK error.
  create temp table if not exists mcp_grant_users (user_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  create temp table if not exists mcp_grant_teams (team_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  delete from mcp_grant_users where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_grant_users
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.profiles pr where pr.id = x::uuid);
  delete from mcp_grant_teams where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_grant_teams
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.teams t where t.id = x::uuid);
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams)
     < jsonb_array_length(coalesce(p_arg->'user_ids', '[]'::jsonb))
       + jsonb_array_length(coalesce(p_arg->'team_ids', '[]'::jsonb)) then
    perform public.orb_raise('NOT_FOUND', 'unknown user or team in the request', jsonb_build_object('entity', 'team'));
  end if;
  -- The grants themselves (RLS-checked).
  insert into public.board_access (board_id, user_id, access)
  select v_board_id, u.user_id, 'edit' from mcp_grant_users u
  on conflict (board_id, user_id) do nothing;
  insert into public.board_team_access (board_id, team_id, access)
  select v_board_id, t.team_id, 'edit' from mcp_grant_teams t
  on conflict (board_id, team_id) do nothing;
  -- Notify ONLY what actually landed (an RLS-dropped insert must not
  -- produce fake 'granted' notifications).
  create temp table if not exists mcp_granted_ok (user_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  delete from mcp_granted_ok where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_granted_ok
  select ba.user_id from public.board_access ba
  join mcp_grant_users u on u.user_id = ba.user_id
  where ba.board_id = v_board_id;
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams) > 0
     and (select count(*) from mcp_granted_ok) = 0
     and (select count(*) from public.board_team_access
          where board_id = v_board_id and team_id in (select team_id from mcp_grant_teams)) = 0 then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board', jsonb_build_object('entity', 'board'));
  end if;
  -- The withheld mention, delivered at last + the access note + the
  -- granter's confirmation ("you provided the access") — the exact rows
  -- the app's grantMentionAccess wrote.
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, body)
  select g.user_id, 'mention', nullif(p_arg->>'card_id', '')::uuid, v_board_id, p_user_id,
         null, v_body
  from mcp_granted_ok g;
  insert into public.notifications (user_id, kind, board_id, actor_id, subject_id)
  select g.user_id, 'access_granted', v_board_id, p_user_id, null
  from mcp_granted_ok g;
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id)
  select p_user_id, 'access_provided', nullif(p_arg->>'card_id', '')::uuid, v_board_id, p_user_id, g.user_id
  from mcp_granted_ok g;
  -- Team flavor: each member gets their (withheld) mention + the access
  -- note; the granter gets one confirmation per team.
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_team_id, body)
  select tm.user_id, 'mention', nullif(p_arg->>'card_id', '')::uuid, v_board_id, p_user_id,
         t.team_id, v_body
  from mcp_grant_teams t
  join public.team_members tm on tm.team_id = t.team_id
  where exists (select 1 from public.board_team_access bta
                where bta.board_id = v_board_id and bta.team_id = t.team_id);
  insert into public.notifications (user_id, kind, board_id, actor_id, subject_team_id)
  select tm.user_id, 'access_granted', v_board_id, p_user_id, t.team_id
  from mcp_grant_teams t
  join public.team_members tm on tm.team_id = t.team_id
  where exists (select 1 from public.board_team_access bta
                where bta.board_id = v_board_id and bta.team_id = t.team_id);
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_team_id)
  select p_user_id, 'access_provided', nullif(p_arg->>'card_id', '')::uuid, v_board_id, p_user_id, t.team_id
  from mcp_grant_teams t
  where exists (select 1 from public.board_team_access bta
                where bta.board_id = v_board_id and bta.team_id = t.team_id);
  -- The inserted rows, as descriptors for the web push fan-out (the
  -- same sets the inserts above just wrote — built from the same
  -- sources, never re-queried).
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', g.user_id, 'kind', 'mention', 'card_id', nullif(p_arg->>'card_id', '')::uuid,
           'board_id', v_board_id, 'actor_id', p_user_id,
           'subject_id', null, 'subject_team_id', null, 'body', v_body)
         order by g.user_id), '[]'::jsonb)
  || coalesce(jsonb_agg(jsonb_build_object(
           'user_id', g.user_id, 'kind', 'access_granted', 'card_id', null,
           'board_id', v_board_id, 'actor_id', p_user_id,
           'subject_id', null, 'subject_team_id', null, 'body', null)
         order by g.user_id), '[]'::jsonb)
  || coalesce(jsonb_agg(jsonb_build_object(
           'user_id', p_user_id, 'kind', 'access_provided', 'card_id', nullif(p_arg->>'card_id', '')::uuid,
           'board_id', v_board_id, 'actor_id', p_user_id,
           'subject_id', g.user_id, 'subject_team_id', null, 'body', null)
         order by g.user_id), '[]'::jsonb)
  into v_push
  from mcp_granted_ok g;
  select v_push || coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', tm.user_id, 'kind', 'mention', 'card_id', nullif(p_arg->>'card_id', '')::uuid,
                    'board_id', v_board_id, 'actor_id', p_user_id,
                    'subject_id', null, 'subject_team_id', t.team_id, 'body', v_body)
                  order by t.team_id, tm.user_id)
           from mcp_grant_teams t
           join public.team_members tm on tm.team_id = t.team_id
           where exists (select 1 from public.board_team_access bta
                         where bta.board_id = v_board_id and bta.team_id = t.team_id)
         ), '[]'::jsonb)
       || coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', tm.user_id, 'kind', 'access_granted', 'card_id', null,
                    'board_id', v_board_id, 'actor_id', p_user_id,
                    'subject_id', null, 'subject_team_id', t.team_id, 'body', null)
                  order by t.team_id, tm.user_id)
           from mcp_grant_teams t
           join public.team_members tm on tm.team_id = t.team_id
           where exists (select 1 from public.board_team_access bta
                         where bta.board_id = v_board_id and bta.team_id = t.team_id)
         ), '[]'::jsonb)
       || coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', p_user_id, 'kind', 'access_provided', 'card_id', nullif(p_arg->>'card_id', '')::uuid,
                    'board_id', v_board_id, 'actor_id', p_user_id,
                    'subject_id', null, 'subject_team_id', t.team_id, 'body', null)
                  order by t.team_id)
           from mcp_grant_teams t
           where exists (select 1 from public.board_team_access bta
                         where bta.board_id = v_board_id and bta.team_id = t.team_id)
         ), '[]'::jsonb)
  into v_push;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('board_id', v_board_id, 'granted_users', (select count(*) from mcp_granted_ok), 'granted_teams', (select count(*) from public.board_team_access bta where bta.board_id = v_board_id and bta.team_id in (select team_id from mcp_grant_teams))),
    -- The rows this op just inserted (web push fan-out; the edge
    -- function only serialises "data", so agents never see this).
    'notifications', v_push);

end;
$$;

-- ── mcp_request_board_access: latest definition 0097_error_catalogue.sql ────
-- + the body stays NULL when the app passes none, and the inserted rows
--   ride the result for the web push fan-out.
create or replace function public.mcp_request_board_access(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_ws uuid;
  v_count int;
  v_body text;
  v_push jsonb := '[]'::jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'request_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if v_ws is null then perform public.orb_raise('NOT_FOUND', 'board not found', jsonb_build_object('entity', 'board')); end if;
  v_body := case when p_arg ? 'body' then left(p_arg->>'body', 200) end;
  -- Valid subjects only (strict uuids that exist as profiles/teams).
  create temp table if not exists mcp_req_subjects (kind text, subject uuid, primary key (kind, subject)) on commit preserve rows;
  delete from mcp_req_subjects where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_req_subjects
  select 'user', x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.profiles pr where pr.id = x::uuid);
  insert into mcp_req_subjects
  select 'team', x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.teams t where t.id = x::uuid);
  if (select count(*) from mcp_req_subjects)
     < jsonb_array_length(coalesce(p_arg->'user_ids', '[]'::jsonb))
       + jsonb_array_length(coalesce(p_arg->'team_ids', '[]'::jsonb)) then
    perform public.orb_raise('NOT_FOUND', 'unknown user or team in the request', jsonb_build_object('entity', 'team'));
  end if;
  -- Ask every workspace owner/admin except the caller, per subject —
  -- but only when a PENDING request for the same (board, subject)
  -- doesn't already exist (repeat calls must not spam).
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body)
  select wm.user_id, 'access_request', nullif(p_arg->>'card_id', '')::uuid, v_board_id, p_user_id,
         case when rs.kind = 'user' then rs.subject else null end,
         case when rs.kind = 'team' then rs.subject else null end,
         v_body
  from public.workspace_members wm
  cross join mcp_req_subjects rs
  where wm.workspace_id = v_ws
    and wm.role in ('owner', 'admin')
    and wm.user_id <> p_user_id
    and not public.access_request_pending(
      v_board_id,
      case when rs.kind = 'user' then rs.subject end,
      case when rs.kind = 'team' then rs.subject end
    );
  -- 'asked' is what THIS call actually sent, not the admin count.
  get diagnostics v_count = row_count;
  -- The inserted rows, as descriptors for the web push fan-out (the
  -- same select that fed the insert, never a re-query).
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', wm.user_id, 'kind', 'access_request', 'card_id', nullif(p_arg->>'card_id', '')::uuid,
           'board_id', v_board_id, 'actor_id', p_user_id,
           'subject_id', case when rs.kind = 'user' then rs.subject else null end,
           'subject_team_id', case when rs.kind = 'team' then rs.subject else null end,
           'body', v_body)
         order by wm.user_id, rs.kind, rs.subject), '[]'::jsonb)
  into v_push
  from public.workspace_members wm
  cross join mcp_req_subjects rs
  where wm.workspace_id = v_ws
    and wm.role in ('owner', 'admin')
    and wm.user_id <> p_user_id
    and not public.access_request_pending(
      v_board_id,
      case when rs.kind = 'user' then rs.subject end,
      case when rs.kind = 'team' then rs.subject end
    );
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('asked', v_count), 'notifications', v_push);

end;
$$;

-- ── mcp_dismiss_access_requests: latest definition 0097_error_catalogue.sql ──
-- + the (asker, card) PAIRS the web resolve path needs: the withheld
--   mention re-delivery is per original asker AND per card it happened
--   on, so distinct pairs — not the flat asker/card lists — are the
--   truth. The flat keys stay for compatibility.
create or replace function public.mcp_dismiss_access_requests(
  p_board_id uuid,
  p_user_id uuid,
  p_team_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_askers uuid[];
  v_cards  uuid[];
  v_pairs  jsonb;
begin
  if not exists (
    select 1 from public.boards b
    join public.workspace_members wm on wm.workspace_id = b.workspace_id
    where b.id = p_board_id
      and wm.user_id = auth.uid()
      and wm.role in ('owner', 'admin')
  ) then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners and admins can resolve access requests', jsonb_build_object('entity', 'workspace'));
  end if;
  select coalesce(array_agg(distinct n.actor_id) filter (where n.actor_id is not null), '{}'::uuid[]),
         coalesce(array_agg(distinct n.card_id) filter (where n.card_id is not null), '{}'::uuid[])
  into v_askers, v_cards
  from public.notifications n
  where n.kind = 'access_request' and n.board_id = p_board_id and n.seen_at is null
    and ((p_user_id is not null and n.subject_id = p_user_id)
      or (p_team_id is not null and n.subject_team_id = p_team_id));
  select coalesce(jsonb_agg(distinct jsonb_build_object('actor_id', n.actor_id, 'card_id', n.card_id)), '[]'::jsonb)
  into v_pairs
  from public.notifications n
  where n.kind = 'access_request' and n.board_id = p_board_id and n.seen_at is null
    and n.actor_id is not null and n.card_id is not null
    and ((p_user_id is not null and n.subject_id = p_user_id)
      or (p_team_id is not null and n.subject_team_id = p_team_id));
  delete from public.notifications n
  where n.kind = 'access_request' and n.board_id = p_board_id and n.seen_at is null
    and ((p_user_id is not null and n.subject_id = p_user_id)
      or (p_team_id is not null and n.subject_team_id = p_team_id));
  return jsonb_build_object('askers', to_jsonb(v_askers), 'cards', to_jsonb(v_cards), 'pairs', v_pairs);
end;
$$;

-- ── mcp_resolve_access_request: latest definition 0097_error_catalogue.sql ───
-- + the web path's re-delivery, moved into SQL (it must not be lost):
--   * grant: the mentioned subject (each team member) gets their
--     withheld MENTION back — per original asker and card, credited to
--     the asker;
--   * every asker's access_provided/access_denied row carries THAT
--     asker's card (the app read it off the pending row);
--   * the inserted rows ride the result for the web push fan-out.
create or replace function public.mcp_resolve_access_request(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_dismissed jsonb;
  v_askers uuid[];
  v_pairs jsonb;
  v_subject uuid;
  v_team uuid;
  v_push jsonb := '[]'::jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'resolve_access_request', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if not public.user_is_workspace_admin_of_board(v_board_id) then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners and admins can resolve access requests', jsonb_build_object('entity', 'workspace'));
  end if;
  v_subject := case when p_arg ? 'user_id' then (p_arg->>'user_id')::uuid end;
  v_team := case when p_arg ? 'team_id' then (p_arg->>'team_id')::uuid end;
  -- Guarded SECURITY DEFINER helper dismisses the pending requests
  -- (cross-user notification writes) and reports the askers + the
  -- (asker, card) pairs.
  v_dismissed := public.mcp_dismiss_access_requests(v_board_id, v_subject, v_team);
  v_askers := coalesce((
    select array_agg(a::uuid)
    from jsonb_array_elements_text(v_dismissed->'askers') as a
  ), '{}'::uuid[]);
  v_pairs := coalesce(v_dismissed->'pairs', '[]'::jsonb);
  if p_arg->>'grant' = 'true' then
    if v_subject is not null then
      insert into public.board_access (board_id, user_id, access)
      values (v_board_id, v_subject, 'edit')
      on conflict (board_id, user_id) do nothing;
      insert into public.notifications (user_id, kind, board_id, actor_id, subject_id)
      values (v_subject, 'access_granted', v_board_id, p_user_id, null);
      -- The withheld mention, delivered at last: per (asker, card) the
      -- request was made on, credited to whoever mentioned them.
      insert into public.notifications (user_id, kind, card_id, board_id, actor_id)
      select v_subject, 'mention', (p->>'card_id')::uuid, v_board_id, (p->>'actor_id')::uuid
      from jsonb_array_elements(v_pairs) as p;
    else
      insert into public.board_team_access (board_id, team_id, access)
      values (v_board_id, v_team, 'edit')
      on conflict (board_id, team_id) do nothing;
      insert into public.notifications (user_id, kind, board_id, actor_id, subject_team_id)
      select tm.user_id, 'access_granted', v_board_id, p_user_id, v_team
      from public.team_members tm where tm.team_id = v_team;
      -- Every member gets the withheld team mention, per (asker, card).
      insert into public.notifications (user_id, kind, card_id, board_id, actor_id)
      select tm.user_id, 'mention', (p->>'card_id')::uuid, v_board_id, (p->>'actor_id')::uuid
      from public.team_members tm
      cross join jsonb_array_elements(v_pairs) as p
      where tm.team_id = v_team;
    end if;
  end if;
  -- Every asker learns the outcome — with the card THEIR request was
  -- made on (the app's pending.find(actor) — any of their cards); a
  -- DENY carries no card, exactly like the app's writer.
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id)
  select a,
         case when p_arg->>'grant' = 'true' then 'access_provided' else 'access_denied' end,
         case when p_arg->>'grant' = 'true' then
           (select (p->>'card_id')::uuid
            from jsonb_array_elements(v_pairs) as p
            where (p->>'actor_id')::uuid = a
            limit 1)
         end,
         v_board_id, p_user_id, v_subject, v_team
  from unnest(v_askers) as a;
  -- The inserted rows, as descriptors for the web push fan-out — built
  -- from the same sources that fed the inserts, never re-queried.
  select coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', v_subject, 'kind', 'access_granted', 'card_id', null,
                    'board_id', v_board_id, 'actor_id', p_user_id,
                    'subject_id', null, 'subject_team_id', null, 'body', null))
           where p_arg->>'grant' = 'true' and v_subject is not null
         ), '[]'::jsonb)
       || coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', v_subject, 'kind', 'mention', 'card_id', (p->>'card_id')::uuid,
                    'board_id', v_board_id, 'actor_id', (p->>'actor_id')::uuid,
                    'subject_id', null, 'subject_team_id', null, 'body', null)
                  order by p->>'actor_id', p->>'card_id')
           from jsonb_array_elements(v_pairs) as p
           where p_arg->>'grant' = 'true' and v_subject is not null
         ), '[]'::jsonb)
       || coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', tm.user_id, 'kind', 'access_granted', 'card_id', null,
                    'board_id', v_board_id, 'actor_id', p_user_id,
                    'subject_id', null, 'subject_team_id', v_team, 'body', null)
                  order by tm.user_id)
           from public.team_members tm
           where tm.team_id = v_team and p_arg->>'grant' = 'true'
         ), '[]'::jsonb)
       || coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', tm.user_id, 'kind', 'mention', 'card_id', (p->>'card_id')::uuid,
                    'board_id', v_board_id, 'actor_id', (p->>'actor_id')::uuid,
                    'subject_id', null, 'subject_team_id', null, 'body', null)
                  order by tm.user_id, p->>'actor_id', p->>'card_id')
           from public.team_members tm
           cross join jsonb_array_elements(v_pairs) as p
           where tm.team_id = v_team and p_arg->>'grant' = 'true'
         ), '[]'::jsonb)
       || coalesce(jsonb_agg(jsonb_build_object(
           'user_id', a,
           'kind', case when p_arg->>'grant' = 'true' then 'access_provided' else 'access_denied' end,
           'card_id', case when p_arg->>'grant' = 'true' then
                      (select (p->>'card_id')::uuid
                       from jsonb_array_elements(v_pairs) as p
                       where (p->>'actor_id')::uuid = a
                       limit 1)
                    end,
           'board_id', v_board_id, 'actor_id', p_user_id,
           'subject_id', v_subject, 'subject_team_id', v_team, 'body', null)
         order by a), '[]'::jsonb)
  into v_push
  from unnest(v_askers) as a;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_board_id, 'granted', (p_arg->>'grant')::boolean, 'user_id', v_subject, 'team_id', v_team, 'askers_notified', coalesce(array_length(v_askers, 1), 0)), 'notifications', v_push);
end;
$$;

-- Grants: the signatures are unchanged (0084 set these), restated so the
-- web path's legality never depends on an old migration's loop.
revoke execute on function public.mcp_create_board(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_board(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_update_board(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_update_board(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_create_list(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_list(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_update_list(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_update_list(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_grant_board_access(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_grant_board_access(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_request_board_access(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_request_board_access(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_resolve_access_request(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_resolve_access_request(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
-- The two delete ops keep their 0097 bodies (the preconditions were
-- already SQL's), but the web path now calls them too — so they get
-- the same tightening every PostgREST-facing op carries: no execute
-- for anon/public (mcp_caller_ok still pins the actor).
revoke execute on function public.mcp_delete_board(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_delete_board(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_delete_list(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_delete_list(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_dismiss_access_requests(uuid, uuid, uuid) from public, anon;
grant  execute on function public.mcp_dismiss_access_requests(uuid, uuid, uuid) to authenticated, service_role;
