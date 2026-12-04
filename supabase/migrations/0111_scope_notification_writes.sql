-- 0111: scope notification writes (card #247).
--
-- The notifications insert contract, stated once:
--   * a row always names the person who caused it as its actor
--     (actor_id = auth.uid() for any write the policy admits);
--   * a board-scoped row is written on a board BOTH the writer and
--     the recipient can see;
--   * a board-less row is only ever the writer's own.
-- Writers whose rows cannot satisfy that contract — membership and
-- access notes that name other people, or notes to a recipient who
-- just lost the board — are SECURITY DEFINER functions that derive
-- every column from the triggering action and carry their own caller
-- checks (the same checks the RLS policies of the tables they write
-- encode). The invite note is one such function; the ops below are
-- the others. Nothing else inserts.

-- ── a recipient-side board visibility probe ──────────────────────────────
-- user_board_access() answers for the JWT subject; notifications are
-- addressed to other people, so the policy needs the same rules for a
-- given user. Same shape, same SECURITY DEFINER read-only contract.
create or replace function public.user_board_access_for(p_board_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select
    case
      when ba.access is not null then ba.access
      when b.owner_id = p_user_id then 'edit'
      when wm.role in ('owner', 'admin') then 'edit'
      when tg.access is not null then tg.access
      else null
    end
  from public.boards b
  left join public.board_access ba
    on ba.board_id = b.id and ba.user_id = p_user_id
  left join public.workspace_members wm
    on wm.workspace_id = b.workspace_id and wm.user_id = p_user_id
  left join (
    select bta.board_id,
           case when bool_or(bta.access = 'edit') then 'edit' else 'view' end as access
      from public.board_team_access bta
      join public.team_members tm
        on tm.team_id = bta.team_id and tm.user_id = p_user_id
     group by bta.board_id
  ) tg on tg.board_id = b.id
  where b.id = p_board_id and p_user_id is not null
    -- answers only a caller who can see the board themselves
    and public.user_board_access(p_board_id) is not null
  limit 1
$$;
revoke execute on function public.user_board_access_for(uuid, uuid) from public, anon;
grant execute on function public.user_board_access_for(uuid, uuid) to authenticated, service_role;

-- ── the insert policy ───────────────────────────────────────────────────
drop policy if exists notifications_insert_actor on public.notifications;
create policy notifications_insert_scoped on public.notifications
  for insert to authenticated with check (
    actor_id = auth.uid()
    and (
      (board_id is null and user_id = auth.uid())
      or (
        board_id is not null
        and public.user_board_access(board_id) is not null
        and public.user_board_access_for(board_id, user_id) is not null
      )
    )
  );

-- ── the ops whose rows the contract above cannot express ─────────────────
-- These six write notes that name other people (team membership, role
-- changes) or reach a recipient after their access changed (revokes,
-- denies, retroactive mentions credited to the original mentioner).
-- As SECURITY DEFINER they derive recipients and actor from the action
-- and state every right the caller needs themselves — the same rights
-- the RLS policies on the tables they write carry.

create or replace function public.mcp_add_team_member(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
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
  -- As definer, row visibility is stated here (teams_select_members).
  if not exists (select 1 from public.teams t
                 where t.id = v_team and public.user_workspace_role(t.workspace_id) is not null) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_team))
       or not public.mcp_op_ok(p_ws_ops, 'add_team_member', (select t.workspace_id from public.teams t where t.id = v_team)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The write right team_members' policies carry: a workspace
  -- owner/admin, or an admin of this team.
  if coalesce(public.user_workspace_role(
       (select t.workspace_id from public.teams t where t.id = v_team)), '') not in ('owner', 'admin')
     and coalesce(public.user_team_role(v_team), '') <> 'admin' then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners/admins or team admins can add members', jsonb_build_object('entity', 'team'));
  end if;
  -- The update half of the upsert: only a workspace owner/admin changes
  -- the row of someone who is already a team admin.
  if coalesce(public.user_workspace_role(
       (select t.workspace_id from public.teams t where t.id = v_team)), '') not in ('owner', 'admin')
     and exists (select 1 from public.team_members tm
                 where tm.team_id = v_team and tm.user_id = v_user and tm.role <> 'member') then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners/admins can change a team admin', jsonb_build_object('entity', 'team'));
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
  -- The person learns they're on the team: the row is board-less and
  -- addressed to them, so it rides this function, not the policy.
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

create or replace function public.mcp_remove_team_member(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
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
  -- As definer, the delete policy is stated here: a workspace
  -- owner/admin removes anyone, a team admin removes a plain member.
  -- Anything else reads as not found, as the policy made it.
  if not exists (
    select 1 from public.team_members tm
    join public.teams t on t.id = tm.team_id
    where tm.team_id = v_team and tm.user_id = v_user
      and (coalesce(public.user_workspace_role(t.workspace_id), '') in ('owner', 'admin')
           or (coalesce(public.user_team_role(v_team), '') = 'admin' and tm.role = 'member'))
  ) then
    perform public.orb_raise('NOT_FOUND', 'member not found or no access', jsonb_build_object('entity', 'member'));
  end if;
  delete from public.team_members
  where team_id = v_team and user_id = v_user;
  if not found then perform public.orb_raise('NOT_FOUND', 'member not found or no access', jsonb_build_object('entity', 'member')); end if;
  -- The person learns they're off the team: the row is board-less and
  -- addressed to them, so it rides this function, not the policy.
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

create or replace function public.mcp_update_member_role(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
  v_role text := p_arg->>'role';
  v_target_role text;
  v_other_owner uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'update_member_role', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if v_role not in ('owner', 'admin', 'member') then
    perform public.orb_raise('VALIDATION', 'invalid role', jsonb_build_object('entity', 'member'));
  end if;
  if v_user = p_user_id then
    perform public.orb_raise('VALIDATION', 'you cannot change your own role', jsonb_build_object('entity', 'member'));
  end if;
  if coalesce(public.user_workspace_role(v_ws), '') not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'only owners and admins can change roles', jsonb_build_object('entity', 'workspace'));
  end if;
  select role into v_target_role
  from public.workspace_members
  where workspace_id = v_ws and user_id = v_user;
  if v_target_role is null then
    perform public.orb_raise('NOT_FOUND', 'that person is not a member', jsonb_build_object('entity', 'member'));
  end if;
  -- The owner tier is owner-managed: only an owner grants, changes or
  -- takes away 'owner' — any owner, including for other owners.
  if (v_role = 'owner' or v_target_role = 'owner')
     and public.user_workspace_role(v_ws) is distinct from 'owner' then
    perform public.orb_raise('FORBIDDEN', 'only an owner can change owner access', jsonb_build_object('entity', 'member'));
  end if;
  -- Demoting an owner may not leave the workspace ownerless, and the
  -- workspaces.owner_id pointer must move to a remaining owner.
  if v_target_role = 'owner' and v_role <> 'owner' then
    select user_id into v_other_owner
    from public.workspace_members
    where workspace_id = v_ws and role = 'owner' and user_id <> v_user
    limit 1;
    if v_other_owner is null then
      perform public.orb_raise('PRECONDITION',
        'the workspace needs at least one owner — promote someone else first',
        jsonb_build_object('entity', 'workspace'));
    end if;
    if (select w.owner_id from public.workspaces w where w.id = v_ws) = v_user then
      update public.workspaces set owner_id = v_other_owner where id = v_ws;
    end if;
  end if;
  update public.workspace_members set role = v_role
  where workspace_id = v_ws and user_id = v_user;
  if not found then
    perform public.orb_raise('NOT_FOUND', 'that person is not a member', jsonb_build_object('entity', 'member'));
  end if;
  -- Promoted to owner/admin: their personal overrides in this
  -- workspace go, so the role speaks for itself.
  if v_role in ('owner', 'admin') then
    delete from public.board_access
    where user_id = v_user
      and board_id in (select b.id from public.boards b where b.workspace_id = v_ws);
  end if;
  -- The person learns their new role wherever they are: the row is
  -- board-less and addressed to them, so it rides this function.
  insert into public.notifications (user_id, kind, actor_id, body)
  values (v_user, 'role_changed', p_user_id,
          case v_role when 'owner' then 'an owner' when 'admin' then 'an admin' else 'a member' end);
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('workspace_id', v_ws, 'user_id', v_user, 'role', v_role),
    'notifications', jsonb_build_array(jsonb_build_object(
      'user_id', v_user, 'kind', 'role_changed', 'card_id', null, 'board_id', null,
      'actor_id', p_user_id, 'subject_id', null, 'subject_team_id', null,
      'body', case v_role when 'owner' then 'an owner' when 'admin' then 'an admin' else 'a member' end)));

end;
$$;

create or replace function public.mcp_set_board_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board uuid := (p_arg->>'board_id')::uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
  v_access text := p_arg->>'access';
  v_ws uuid;
  v_first_grant boolean := false;
  v_blocked boolean := false;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- As definer, row visibility is stated here (boards_select_member).
  if not exists (select 1 from public.boards b
                 where b.id = v_board
                   and (b.owner_id = auth.uid() or public.user_board_access(b.id) is not null)) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  v_ws := (select b.workspace_id from public.boards b where b.id = v_board);
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'set_board_access', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'access' and v_access not in ('edit', 'view') then
    perform public.orb_raise('VALIDATION', 'invalid access level', jsonb_build_object('entity', 'board'));
  end if;
  -- The delegation right board_access' policies carry (the same gate
  -- mcp_grant_board_access states): a workspace owner/admin, an editor
  -- on a delegation-enabled board, or a team admin on the board.
  if not (
    public.user_is_workspace_admin_of_board(v_board)
    or (coalesce((select b.access_delegation from public.boards b where b.id = v_board), false)
        and public.user_board_access(v_board) = 'edit')
    or public.user_is_team_admin_on_board(v_board)
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot manage access on this board', jsonb_build_object('entity', 'board'));
  end if;

  if v_access is null then
    -- Clear.
    delete from public.board_access where board_id = v_board and user_id = v_user;
    -- Locked out? Only when NO other way in survives the delete.
    select (not exists (select 1 from public.board_access ba
                        where ba.board_id = v_board and ba.user_id = v_user)
            and v_user is distinct from (select b.owner_id from public.boards b where b.id = v_board)
            and not exists (select 1 from public.workspace_members wm
                            where wm.workspace_id = v_ws and wm.user_id = v_user
                              and wm.role in ('owner', 'admin'))
            and not exists (select 1 from public.board_team_access bta
                            join public.team_members tm
                              on tm.team_id = bta.team_id and tm.user_id = v_user
                            where bta.board_id = v_board))
      into v_blocked;
    if v_blocked then
      -- The note reaches the recipient AFTER their access is gone, so
      -- it rides this function, not the insert policy.
      insert into public.notifications (user_id, kind, board_id, actor_id)
      values (v_user, 'access_revoked', v_board, p_user_id);
      return jsonb_build_object(
        'ok', true,
        'data', jsonb_build_object('board_id', v_board, 'user_id', v_user, 'access', null),
        'notifications', jsonb_build_array(jsonb_build_object(
          'user_id', v_user, 'kind', 'access_revoked', 'card_id', null,
          'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
          'subject_team_id', null, 'body', null)));
    end if;
    return jsonb_build_object(
      'ok', true,
      'data', jsonb_build_object('board_id', v_board, 'user_id', v_user, 'access', null),
      'notifications', '[]'::jsonb);
  end if;

  -- Grant: first access? People whose role already implies the board
  -- (board owner, workspace owner/admin) never need the note; the
  -- previous state is read BEFORE the write, like the old writer.
  select (not exists (select 1 from public.board_access ba
                      where ba.board_id = v_board and ba.user_id = v_user)
          and v_user is distinct from (select b.owner_id from public.boards b where b.id = v_board)
          and not exists (select 1 from public.workspace_members wm
                          where wm.workspace_id = v_ws and wm.user_id = v_user
                            and wm.role in ('owner', 'admin')))
    into v_first_grant;
  insert into public.board_access (board_id, user_id, access)
  values (v_board, v_user, v_access)
  on conflict (board_id, user_id) do update set access = excluded.access;
  if v_first_grant then
    insert into public.notifications (user_id, kind, board_id, actor_id)
    values (v_user, 'access_granted', v_board, p_user_id);
    return jsonb_build_object(
      'ok', true,
      'data', jsonb_build_object('board_id', v_board, 'user_id', v_user, 'access', v_access),
      'notifications', jsonb_build_array(jsonb_build_object(
        'user_id', v_user, 'kind', 'access_granted', 'card_id', null,
        'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
        'subject_team_id', null, 'body', null)));
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('board_id', v_board, 'user_id', v_user, 'access', v_access),
    'notifications', '[]'::jsonb);

end;
$$;

create or replace function public.mcp_set_board_team_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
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
  -- As definer, row visibility is stated here (boards_select_member).
  if not exists (select 1 from public.boards b
                 where b.id = v_board
                   and (b.owner_id = auth.uid() or public.user_board_access(b.id) is not null)) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- The team must live in the board's workspace (the app's upsert
  -- relied on the FK; the op says it instead).
  if not exists (
    select 1 from public.teams t
    where t.id = v_team
      and public.user_workspace_role(t.workspace_id) is not null
      and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board)
  ) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board))
       or not public.mcp_op_ok(p_ws_ops, 'set_board_team_access', (select b.workspace_id from public.boards b where b.id = v_board)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The delegation right board_team_access' policies carry: a
  -- workspace owner/admin, or a team admin with edit on the board.
  if not (
    coalesce(public.user_workspace_role(
      (select b.workspace_id from public.boards b where b.id = v_board)), '') in ('owner', 'admin')
    or (coalesce(public.user_team_role(v_team), '') = 'admin'
        and public.user_board_access(v_board) = 'edit')
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot manage team access on this board', jsonb_build_object('entity', 'board'));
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
    -- The notes reach the recipients AFTER their access is gone, so
    -- they ride this function, not the insert policy.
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
  insert into public.notifications (user_id, kind, board_id, actor_id)
  select u, 'access_granted', v_board, p_user_id
  from unnest(v_gaining) as u;
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', u, 'kind', 'access_granted', 'card_id', null,
    'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
    'subject_team_id', null, 'body', null) order by u), '[]'::jsonb) into v_push
  from unnest(v_gaining) as u;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('board_id', v_board, 'team_id', v_team, 'access', v_access),
    'notifications', v_push);

end;
$$;

create or replace function public.mcp_resolve_access_request(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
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
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  -- As definer, row visibility is stated here (boards_select_member).
  if not exists (select 1 from public.boards b
                 where b.id = v_board_id
                   and (b.owner_id = auth.uid() or public.user_board_access(b.id) is not null)) then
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
  -- A team subject must live in the board's workspace (the same rule
  -- set_board_team_access states).
  if v_team is not null and not exists (
    select 1 from public.teams t
    where t.id = v_team
      and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id)
  ) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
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

-- ── the invite note ──────────────────────────────────────────────────────
-- The in-app half of an invite: the invited person (an existing user
-- with a pending invite for their email) hears about it in the bell.
-- The row is board-less and addressed to the invitee, so it rides a
-- guarded SECURITY DEFINER function; every column is derived from the
-- invite itself — the caller must hold the workspace right that
-- creates invites, the recipient is the invite's own account, and
-- the click target is the invite's own token.
create or replace function public.notify_workspace_invite(p_workspace_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
  v_name text;
  v_token text;
begin
  if auth.uid() is null or p_workspace_id is null or coalesce(p_email, '') = '' then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The same right the invite flow itself holds: workspace owners and
  -- admins invite people.
  if coalesce(public.user_workspace_role(p_workspace_id), '') not in ('owner', 'admin') then
    perform public.orb_raise('NOT_FOUND', 'workspace not found or no access', jsonb_build_object('entity', 'workspace'));
  end if;
  -- Everything from the invite row: the invited account, the
  -- workspace name, and the token's own path (same-origin, so the
  -- stored link can never point anywhere but the app).
  select pr.id into v_user
  from public.profiles pr
  where pr.email = p_email;
  select w.name, i.token into v_name, v_token
  from public.workspaces w
  join public.workspace_invites i on i.workspace_id = w.id
  where w.id = p_workspace_id
    and i.email = p_email
    and i.status = 'pending'
    and (i.expires_at is null or i.expires_at > now());
  if v_user is null or v_token is null then
    return;  -- no account for that email, or no live invite: nothing to say
  end if;
  insert into public.notifications (user_id, kind, actor_id, body, href)
  values (v_user, 'invite', auth.uid(), v_name, '/invite/' || v_token);
end;
$$;
revoke execute on function public.notify_workspace_invite(uuid, text) from public, anon;
grant execute on function public.notify_workspace_invite(uuid, text) to authenticated, service_role;

-- The flipped ops are SECURITY DEFINER now: their execute grant follows
-- the 0094 pattern — signed-in callers and the service role only.
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.mcp_add_team_member(uuid, jsonb, uuid[], jsonb)',
    'public.mcp_remove_team_member(uuid, jsonb, uuid[], jsonb)',
    'public.mcp_update_member_role(uuid, jsonb, uuid[], jsonb)',
    'public.mcp_set_board_access(uuid, jsonb, uuid[], jsonb)',
    'public.mcp_set_board_team_access(uuid, jsonb, uuid[], jsonb)',
    'public.mcp_resolve_access_request(uuid, jsonb, uuid[], jsonb)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- ── the mention helpers: a card must belong to the board ─────────────────
-- Both stay invoker (their rows pass the policy: actor = caller,
-- recipients all see the board). One input was never stated: the card
-- the click target names must belong to the board the row is scoped
-- to, or the row's link points off the board. Latest definitions
-- (0110) with that check added.
create or replace function public.notify_card_description_mentions(p_actor_id uuid, p_board_id uuid, p_card_id uuid, p_body text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_all boolean := p_body ~* '\]\(all:everyone\)';
  v_targets uuid[];
  v_rows jsonb;
begin
  -- Callable through PostgREST like the ops that use it, so it pins the
  -- actor to the JWT subject the same way (ADR-5).
  if not public.mcp_caller_ok(p_actor_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The click target must belong to the board the mention is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;

  -- The audience (a pure read — WITH is safe on the read side).
  with
    direct as (
      select distinct (m[1])::uuid as uid
      from regexp_matches(coalesce(p_body, ''),
                          '\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
    ),
    teamies as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(p_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.team_members tm on tm.team_id = (m[1])::uuid
    ),
    audience as (
      -- The app's audience is ONLY the mention targets (an @all alone
      -- addresses nobody here) — minus the author.
      select u.uid,
             exists (select 1 from direct d where d.uid = u.uid) as is_direct,
             exists (select 1 from teamies t where t.uid = u.uid) as is_team
      from (select uid from direct union select uid from teamies) u
      where u.uid is distinct from p_actor_id
    ),
    accessible as (
      -- Mirror the app's filterInaccessible (the user_board_access
      -- rules): a mention that lands on someone who cannot see the
      -- board must not notify.
      select a.uid, a.is_direct, a.is_team,
             coalesce(public.chat_audience_level(p_board_id, p_card_id, a.uid),
                      'mentions_team') as level
      from audience a
      where exists (select 1 from public.board_access ba
                     where ba.board_id = p_board_id and ba.user_id = a.uid)
         or exists (select 1 from public.boards b
                    where b.id = p_board_id and b.owner_id = a.uid)
         or exists (select 1 from public.boards b
                    join public.workspace_members wm on wm.workspace_id = b.workspace_id
                    where b.id = p_board_id and wm.user_id = a.uid
                      and wm.role in ('owner', 'admin'))
         or exists (select 1 from public.team_members tm
                    join public.board_team_access bta on bta.team_id = tm.team_id
                    where bta.board_id = p_board_id and tm.user_id = a.uid)
    )
  select coalesce(array_agg(c.uid order by c.uid), '{}'::uuid[])
  into v_targets
  from accessible c
  where c.level <> 'none'
    and (c.is_direct or v_all or (c.is_team and c.level in ('mentions_team', 'all')));

  if array_length(v_targets, 1) is null then
    return '[]'::jsonb;
  end if;

  -- The loud rows: a PLAIN insert-select over the resolved targets —
  -- never a data-modifying CTE (an INSERT inside a CTE fails the
  -- notifications RLS WITH CHECK, which reads the caller's JWT).
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select t, 'mention', p_card_id, p_board_id, p_actor_id,
         left(coalesce(p_body, ''), 200)
  from unnest(v_targets) as t;

  -- The inserted rows, as descriptors for the web push fan-out (the
  -- same set the insert just wrote).
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
           'board_id', p_board_id, 'actor_id', p_actor_id,
           'body', left(coalesce(p_body, ''), 200))
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_targets) as t;
  return v_rows;
end;
$$;

create or replace function public.notify_chat_mentions(p_actor_id uuid, p_board_id uuid, p_card_id uuid, p_body text, p_followers uuid[] DEFAULT '{}'::uuid[])
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_all     boolean;
  v_targets uuid[];
  v_quiet   uuid[];
  v_ws      uuid;
  v_rows    jsonb;
begin
  -- Callable through PostgREST like the ops that use it, so it pins
  -- the actor to the JWT subject the same way (ADR-5).
  if not public.mcp_caller_ok(p_actor_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The click target must belong to the board the mention is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;

  select b.workspace_id into v_ws from public.boards b where b.id = p_board_id;
  if v_ws is null then
    return jsonb_build_object('loud', '[]'::jsonb,
                               'withheld_users', '[]'::jsonb,
                               'withheld_teams', '[]'::jsonb);
  end if;

  v_all := exists (select 1 from public.parse_mentions(p_body) pm where pm.kind = 'all');

  -- The audience (a pure read — WITH is safe on the read side):
  -- workspace members who can see the board, minus the author. The loud
  -- and quiet target sets are resolved in ONE statement (a WITH is
  -- scoped to a single query).
  with
    mentioned as (
      select distinct ref from public.parse_mentions(p_body) pm where pm.kind = 'user'
    ),
    mentioned_teams as (
      select distinct ref from public.parse_mentions(p_body) pm where pm.kind = 'team'
    ),
    audience as (
      select wm.user_id as uid
      from public.workspace_members wm
      where wm.workspace_id = v_ws
        and wm.user_id is distinct from p_actor_id
        and (
          exists (select 1 from public.board_access ba
                  where ba.board_id = p_board_id and ba.user_id = wm.user_id)
          or exists (select 1 from public.boards b
                     where b.id = p_board_id and b.owner_id = wm.user_id)
          or wm.role in ('owner', 'admin')
          or exists (select 1 from public.team_members tm
                     join public.board_team_access bta on bta.team_id = tm.team_id
                     where bta.board_id = p_board_id and tm.user_id = wm.user_id)
        )
    ),
    resolved as (
      select a.uid,
             exists (select 1 from mentioned m where m.ref = a.uid) as is_direct,
             exists (select 1 from public.team_members tm
                     join mentioned_teams mt on mt.ref = tm.team_id
                     where tm.user_id = a.uid) as is_team,
             -- The level (the app's chatLevelFor): the audience member's
             -- saved pref through chat_audience_level (0110) — a saved
             -- pref always wins; the default rides follower status.
             coalesce(public.chat_audience_level(p_board_id, p_card_id, a.uid),
                      case when a.uid = any (coalesce(p_followers, '{}'::uuid[]))
                           then 'all' else 'mentions_team' end) as level
      from audience a
    )
  select coalesce(array_agg(r.uid order by r.uid) filter (where r.level <> 'none'
                     and (r.is_direct or v_all or (r.is_team and r.level in ('mentions_team', 'all')))),
                 '{}'::uuid[]),
         coalesce(array_agg(r.uid order by r.uid) filter (where r.level = 'all'
                     and not (r.is_direct or v_all or r.is_team)),
                 '{}'::uuid[])
  into v_targets, v_quiet
  from resolved r;

  -- The loud rows: a PLAIN insert-select over the resolved targets —
  -- never a data-modifying CTE (an INSERT inside a CTE fails the
  -- notifications RLS WITH CHECK, which reads the caller's JWT).
  if array_length(v_targets, 1) > 0 then
    insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
    select distinct on (t) t, 'mention', p_card_id, p_board_id, p_actor_id,
           left(coalesce(p_body, ''), 200)
    from unnest(v_targets) as t;
  end if;
  -- The quiet rows (the inbox's chat section — never pushed).
  if array_length(v_quiet, 1) > 0 then
    insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
    select distinct on (t) t, 'chat', p_card_id, p_board_id, p_actor_id,
           left(coalesce(p_body, ''), 200)
    from unnest(v_quiet) as t;
  end if;

  -- The withheld report: mentioned people who cannot see the board,
  -- and mentioned teams with no accessible member at all.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.ref, 'name',
             coalesce(nullif(pr.display_name, ''), split_part(pr.email, '@', 1), 'someone'))
           order by x.ref), '[]'::jsonb)
  into v_rows
  from (select distinct ref from public.parse_mentions(p_body) pm
        where pm.kind = 'user' and ref is distinct from p_actor_id) x
  left join public.profiles pr on pr.id = x.ref
  where not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws
      and wm.user_id = x.ref
      and (
        exists (select 1 from public.board_access ba
                where ba.board_id = p_board_id and ba.user_id = x.ref)
        or exists (select 1 from public.boards b
                   where b.id = p_board_id and b.owner_id = x.ref)
        or wm.role in ('owner', 'admin')
        or exists (select 1 from public.team_members tm
                   join public.board_team_access bta on bta.team_id = tm.team_id
                   where bta.board_id = p_board_id and tm.user_id = x.ref)
      ));

  return jsonb_build_object(
    'loud', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'body', left(coalesce(p_body, ''), 200))
             order by t)
      from unnest(v_targets) as t), '[]'::jsonb),
    'withheld_users', v_rows,
    'withheld_teams', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.ref, 'name', coalesce(te.name, 'a team')) order by x.ref)
      from (select distinct ref from public.parse_mentions(p_body) pm
            where pm.kind = 'team') x
      left join public.teams te on te.id = x.ref
      -- A team is withheld when NO member of it can see the board.
      where not exists (
        select 1 from public.team_members tm
        join public.workspace_members wm
          on wm.user_id = tm.user_id and wm.workspace_id = v_ws
        where tm.team_id = x.ref
          and (
            exists (select 1 from public.board_access ba
                    where ba.board_id = p_board_id and ba.user_id = tm.user_id)
            or exists (select 1 from public.boards b
                       where b.id = p_board_id and b.owner_id = tm.user_id)
            or wm.role in ('owner', 'admin')
            or exists (select 1 from public.board_team_access bta
                       join public.team_members tm2 on tm2.team_id = bta.team_id
                       where bta.board_id = p_board_id and tm2.user_id = tm.user_id)
          )
      )
    ), '[]'::jsonb));

end;
$$;

-- ── assignment notes ─────────────────────────────────────────────────────
-- mcp_update_card, from its latest definition (0101): one change, the
-- newly assigned are filtered to people who can see the board, so one
-- who cannot never takes the others' notes down with the statement.
create or replace function public.mcp_update_card(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_card_id  uuid;
  v_board_id uuid;
  v_title    text;
  v_prio     text;
  v_desc     text;
  v_prev     uuid[];
  v_added    uuid[];
  v_push     jsonb := '[]'::jsonb;
  v_rows     jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- The web's provisional echo (0012): a card opened mid-provisional can
  -- still carry its temp id — the durable row (same client_op) is
  -- already in the database. RLS gates the fallback to visible cards.
  if not exists (select 1 from public.cards c where c.id = v_card_id)
     and p_arg ? 'client_op' then
    select c.id into v_card_id
    from public.cards c
    where c.client_op = (p_arg->>'client_op')::uuid
    limit 1;
  end if;
  -- Capture the BEFORE state: timeline diffs read "from -> to"
  -- (same events the web app logged).
  select c.board_id, c.title, coalesce(c.priority, ''), c.description
  into v_board_id, v_title, v_prio, v_desc
  from public.cards c where c.id = v_card_id;
  if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_card', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;

  if p_arg ? 'title' then
    update public.cards set title = left(p_arg->>'title', 200) where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    if left(p_arg->>'title', 200) is distinct from v_title then
      perform public.log_event(p_user_id, 'renamed', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', v_title, 'to', left(p_arg->>'title', 200)));
    end if;
  end if;
  if p_arg ? 'description' then
    update public.cards set description = left(coalesce(p_arg->>'description', ''), 8000) where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    -- The trail renders the diff only for string snapshots (0063), and a
    -- null -> '' edit IS a change (the app compared against null too).
    if v_desc is distinct from left(coalesce(p_arg->>'description', ''), 8000) then
      perform public.log_event(p_user_id, 'description', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', coalesce(v_desc, ''), 'to', left(coalesce(p_arg->>'description', ''), 8000)));
      -- Mention backlinks: cards cited in the new description get a
      -- 'mentioned' row in their own trail (the host card is the
      -- dedupe anchor). Best effort in the app — failures never broke
      -- the write, so they must not here either (L4 rule 5).
      begin
        perform public.log_card_mentions(left(coalesce(p_arg->>'description', ''), 8000), 'description', v_board_id, v_card_id, v_card_id);
        perform public.log_board_mentions(left(coalesce(p_arg->>'description', ''), 8000), 'description', v_board_id, v_card_id, v_card_id);
      exception when others then
        raise warning 'update_card description backlinks failed: %', sqlerrm;
      end;
    end if;
    -- Description mentions: everyone @referenced in the description.
    -- The app notified on EVERY description-carrying update — changed
    -- or not (the drawer re-saves the field) — so the guard matches.
    -- Best effort too.
    begin
      v_push := v_push || public.notify_card_description_mentions(
        p_user_id, v_board_id, v_card_id, left(coalesce(p_arg->>'description', ''), 8000));
    exception when others then
      raise warning 'update_card mention notifications failed: %', sqlerrm;
    end;
  end if;
  if p_arg ? 'priority' then
    if nullif(p_arg->>'priority', '') is not null
       and p_arg->>'priority' not in ('low', 'medium', 'high', 'urgent') then
      perform public.orb_raise('VALIDATION', 'priority must be one of low, medium, high, urgent (or empty)');
    end if;
    update public.cards set priority = nullif(p_arg->>'priority', '') where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    if coalesce(p_arg->>'priority', '') is distinct from v_prio then
      perform public.log_event(p_user_id, 'priority', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', nullif(v_prio, ''), 'to', nullif(p_arg->>'priority', '')));
    end if;
  end if;
  -- Tags: replace the linked set (the tags themselves are shared rows).
  -- One transaction: a failure anywhere rolls the delete back, so the
  -- card never loses the tags it had (the bug this card fixes).
  if p_arg ? 'tag_ids' then
    select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
    if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
    select coalesce(array_agg(ct.tag_id order by ct.tag_id), '{}'::uuid[]) into v_prev
    from public.card_tags ct where ct.card_id = v_card_id;
    delete from public.card_tags where card_id = v_card_id;
    insert into public.card_tags (card_id, tag_id)
    select distinct v_card_id, x::uuid
    from jsonb_array_elements_text(p_arg->'tag_ids') as x
    where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      -- Tags are workspace vocabulary: only this card's workspace's
      -- tags may be attached (round-3: cross-workspace injection).
      and exists (
        select 1 from public.tags t
        where t.id = x::uuid
          and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id)
      );
    -- Timeline: tags added / removed — ids + name snapshots. This
    -- event was missing from MCP entirely (0058); the web app logs
    -- the same shape.
    if exists (
         select 1 from public.card_tags ct
         where ct.card_id = v_card_id and not (ct.tag_id = any (v_prev))
       )
       or exists (
         select 1
         from unnest(v_prev) as x
         where not exists (
           select 1 from public.card_tags ct
           where ct.card_id = v_card_id and ct.tag_id = x
         )
       ) then
      perform public.log_event(p_user_id, 'tags', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
        'added', coalesce((
          select jsonb_agg(jsonb_build_object('id', ct.tag_id, 'name', t.name) order by ct.tag_id)
          from public.card_tags ct
          join public.tags t on t.id = ct.tag_id
          where ct.card_id = v_card_id and not (ct.tag_id = any (v_prev))
        ), '[]'::jsonb),
        'removed', coalesce((
          select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.id)
          from public.tags t
          where t.id = any (v_prev)
            and not exists (
              select 1 from public.card_tags ct
              where ct.card_id = v_card_id and ct.tag_id = t.id
            )
        ), '[]'::jsonb)
      ));
    end if;
  end if;
  -- Assignees: replace-set semantics, exactly like the app's updateCard.
  if p_arg ? 'assignees' then
    select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
    if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
    -- Remember who is assigned now, so only NEWLY added people notify.
    select coalesce(array_agg(a.user_id order by a.user_id), '{}'::uuid[]) into v_prev
    from public.card_assignees a where a.card_id = v_card_id;
    delete from public.card_assignees where card_id = v_card_id;
    insert into public.card_assignees (card_id, user_id)
    select distinct v_card_id, x::uuid
    from jsonb_array_elements_text(p_arg->'assignees') as x
    where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    -- The app notifies people newly assigned (never the actor
    -- themselves) and web-pushes each row; the push fan-out is the web
    -- wrapper's job, so the inserted rows ride the result. Best effort:
    -- a notification failure never broke the app's write.
    begin
      -- Who is newly assigned (never the actor) — resolved first so
      -- the insert can stay a PLAIN insert-select (an INSERT inside a
      -- data-modifying CTE fails the notifications RLS WITH CHECK,
      -- which reads the caller's JWT).
      select coalesce(array_agg(a.user_id order by a.user_id), '{}'::uuid[]) into v_added
      from public.card_assignees a
      where a.card_id = v_card_id
        and not (a.user_id = any (v_prev))
        and a.user_id is distinct from p_user_id
        -- a note only reaches someone who can see the board
        and public.user_board_access_for(v_board_id, a.user_id) is not null;
      if array_length(v_added, 1) > 0 then
        insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
        select t, 'assignment', v_card_id, v_board_id, p_user_id, null
        from unnest(v_added) as t;
        -- The inserted rows, as descriptors for the web push fan-out.
        select coalesce(jsonb_agg(jsonb_build_object(
                 'user_id', t, 'kind', 'assignment', 'card_id', v_card_id,
                 'board_id', v_board_id, 'actor_id', p_user_id, 'body', null)
               order by t), '[]'::jsonb)
        into v_rows
        from unnest(v_added) as t;
        v_push := v_push || v_rows;
      end if;
    exception when others then
      raise warning 'update_card assignment notifications failed: %', sqlerrm;
    end;
    -- Timeline: who got assigned / unassigned — ids + name snapshots
    -- (0058: chips resolve the CURRENT name by id; the snapshot is
    -- the fallback when the person is gone — the app's own fallback
    -- chain: display name, email local part, 'someone'). Only logged
    -- when the replace actually changed the set (same noise filter as
    -- the web writer).
    if exists (
         select 1 from public.card_assignees a
         where a.card_id = v_card_id and not (a.user_id = any (v_prev))
       )
       or exists (
         select 1
         from unnest(v_prev) as x
         where not exists (
           select 1 from public.card_assignees a
           where a.card_id = v_card_id and a.user_id = x
         )
       ) then
      perform public.log_event(p_user_id, 'assignees', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
        'added', coalesce((
          select jsonb_agg(jsonb_build_object('id', a.user_id, 'name', coalesce(pr.display_name, split_part(pr.email, '@', 1), 'someone')) order by a.user_id)
          from public.card_assignees a
          left join public.profiles pr on pr.id = a.user_id
          where a.card_id = v_card_id and not (a.user_id = any (v_prev))
        ), '[]'::jsonb),
        'removed', coalesce((
          select jsonb_agg(jsonb_build_object('id', pr.id, 'name', coalesce(pr.display_name, split_part(pr.email, '@', 1), 'someone')) order by pr.id)
          from public.profiles pr
          where pr.id = any (v_prev)
            and not exists (
              select 1 from public.card_assignees a
              where a.card_id = v_card_id and a.user_id = pr.id
            )
        ), '[]'::jsonb)
      ));
    end if;
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('card_id', v_card_id) || coalesce((select jsonb_build_object('title', c.title, 'priority', c.priority, 'description', c.description) from public.cards c where c.id = v_card_id), '{}'::jsonb),
    -- The loud rows this op just inserted (web push fan-out; the edge
    -- function only serialises "data", so agents never see this).
    'notifications', v_push);

end;
$$;
