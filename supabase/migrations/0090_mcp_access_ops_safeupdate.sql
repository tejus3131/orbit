-- 0090: grant_board_access / request_board_access failed with "DELETE
-- requires a WHERE clause" (card #111).
--
-- Both ops reset their session-scoped scratch tables with a bare
-- `delete from <temp table>;`. PostgREST sessions (the authenticator
-- role) preload pg-safeupdate, which rejects any DELETE without a WHERE
-- clause, so every MCP call of these two ops raised 21000 before doing
-- anything. psql, and therefore pgTAP, never loads safeupdate, which is
-- why the local suite didn't see it. The scratch-table resets now say
-- `where true`. They clear only the caller's own session temp tables, as
-- before.
--
-- While request_board_access is open: its "don't re-ask while a request
-- is pending" check read other admins' notifications as the caller.
-- Since 0087 turned RLS on for notifications the caller sees only their
-- own inbox, so repeat calls re-notified every admin. The check moves to
-- access_request_pending(), a SECURITY DEFINER predicate that answers one
-- boolean about a board the caller can already see.
--
-- No table or row changes: function bodies and one new function.

-- Is an access request for this (board, user-or-team) still unresolved?
-- SECURITY DEFINER because the pending requests are rows in OTHER
-- admins' inboxes, which notifications' own-row RLS hides from the
-- asker. It returns only a boolean, and only for a board the caller can
-- see (otherwise false), so it reveals nothing the caller couldn't learn
-- by asking.
create or replace function public.access_request_pending(p_board_id uuid, p_user_id uuid, p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.user_board_access(p_board_id) is not null
     and exists (
       select 1 from public.notifications n
       where n.kind = 'access_request'
         and n.board_id = p_board_id
         and n.seen_at is null
         and ((p_user_id is not null and n.subject_id = p_user_id)
           or (p_team_id is not null and n.subject_team_id = p_team_id))
     )
$$;

revoke execute on function public.access_request_pending(uuid, uuid, uuid) from public, anon;
grant execute on function public.access_request_pending(uuid, uuid, uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mcp_grant_board_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    raise exception 'unknown user';
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    raise exception 'board not found or no access';
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'grant_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    raise exception 'this connection does not have that permission in this workspace';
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
    raise exception 'you cannot grant access on this board (needs the board''s access delegation setting with edit access, or a workspace owner/admin)';
  end if;
  -- Valid subjects only: strict uuids that exist. A bogus id must
  -- never kill the op with a raw FK error.
  create temp table if not exists mcp_grant_users (user_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  create temp table if not exists mcp_grant_teams (team_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  delete from mcp_grant_users where true;  -- 0090: pg-safeupdate needs a WHERE
  insert into mcp_grant_users
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.profiles pr where pr.id = x::uuid);
  delete from mcp_grant_teams where true;  -- 0090: pg-safeupdate needs a WHERE
  insert into mcp_grant_teams
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.teams t where t.id = x::uuid);
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams)
     < jsonb_array_length(coalesce(p_arg->'user_ids', '[]'::jsonb))
       + jsonb_array_length(coalesce(p_arg->'team_ids', '[]'::jsonb)) then
    raise exception 'unknown user or team in the request';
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
  delete from mcp_granted_ok where true;  -- 0090: pg-safeupdate needs a WHERE
  insert into mcp_granted_ok
  select ba.user_id from public.board_access ba
  join mcp_grant_users u on u.user_id = ba.user_id
  where ba.board_id = v_board_id;
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams) > 0
     and (select count(*) from mcp_granted_ok) = 0
     and (select count(*) from public.board_team_access
          where board_id = v_board_id and team_id in (select team_id from mcp_grant_teams)) = 0 then
    raise exception 'you cannot grant access on this board';
  end if;
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, body)
  select g.user_id, 'mention', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id,
         null, left(coalesce(p_arg->>'body', ''), 200)
  from mcp_granted_ok g;
  insert into public.notifications (user_id, kind, board_id, actor_id, subject_id)
  select g.user_id, 'access_granted', v_board_id, p_user_id, null
  from mcp_granted_ok g;
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id)
  select p_user_id, 'access_provided', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id, g.user_id
  from mcp_granted_ok g;
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_team_id, body)
  select tm.user_id, 'mention', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id,
         t.team_id, left(coalesce(p_arg->>'body', ''), 200)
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
  select p_user_id, 'access_provided', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id, t.team_id
  from mcp_grant_teams t
  where exists (select 1 from public.board_team_access bta
                where bta.board_id = v_board_id and bta.team_id = t.team_id);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_board_id, 'granted_users', (select count(*) from mcp_granted_ok), 'granted_teams', (select count(*) from public.board_team_access bta where bta.board_id = v_board_id and bta.team_id in (select team_id from mcp_grant_teams))));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_request_board_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_ws uuid;
  v_count int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    raise exception 'unknown user';
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    raise exception 'board not found or no access';
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'request_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    raise exception 'this connection does not have that permission in this workspace';
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if v_ws is null then raise exception 'board not found'; end if;
  -- Valid subjects only (strict uuids that exist as profiles/teams).
  create temp table if not exists mcp_req_subjects (kind text, subject uuid, primary key (kind, subject)) on commit preserve rows;
  delete from mcp_req_subjects where true;  -- 0090: pg-safeupdate needs a WHERE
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
    raise exception 'unknown user or team in the request';
  end if;
  -- Ask every workspace owner/admin except the caller, per subject —
  -- but only when a PENDING request for the same (board, subject)
  -- doesn't already exist (repeat calls must not spam).
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body)
  select wm.user_id, 'access_request', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id,
         case when rs.kind = 'user' then rs.subject else null end,
         case when rs.kind = 'team' then rs.subject else null end,
         left(coalesce(p_arg->>'body', ''), 200)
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
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('asked', v_count));

end;
$function$;
