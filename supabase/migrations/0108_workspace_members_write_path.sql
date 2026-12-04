-- 0108: single write path for the workspace settings and member surface
-- (card #132 second half, ADR-5 part 4).
--
-- The web server fns in src/lib/workspaces.ts for renaming the
-- workspace, the board_creation setting, the invite allowlist, deleting
-- the workspace, member role changes, leave, remove, invite revocation
-- and per-board access now call the same per-op functions (web:
-- supabase.rpc under the caller's JWT; mcp_caller_ok pins the acting
-- user to the JWT subject). Web calls leave p_scope/p_ws_ops at their
-- defaults (unrestricted — RLS is the gate) and carry no agent
-- provenance.
--
-- Every op here has no MCP tool yet, so mcp_exec (the thin dispatcher,
-- 0100) has no branch for them: the web path is their only caller for
-- now. They still follow the per-op contract in full — caller RLS,
-- scope/op gates, catalogue errors — so an MCP twin is a dispatcher
-- line away, never a rewrite.
--
-- The recreated-from-latest rule does not apply: none of these
-- functions existed before (0106 listed them as planned). Helpers used (mcp_caller_ok, mcp_scope_ok,
-- mcp_op_ok, orb_raise, user_workspace_role) are referenced, not
-- redefined.
--
-- The 0105 column guards hold under the caller's own JWT, so no op is a
-- definer (the only one here is the membership cleanup trigger): owner-tier workspace_members changes and
-- workspaces.owner_id moves happen only when the acting user is a
-- workspace owner, which every op here checks BEFORE the write — the
-- guards stay the floor, the ops give the friendly catalogue error
-- first.
--
-- Web-only keys ride p_arg, as in 0103/0106. The ops take no key that
-- widens anything: every argument names a row or a value the caller
-- could already write under RLS.

-- ── mcp_update_workspace: NEW (no MCP tool yet) ──────────────────────────
-- The web's renameWorkspace, updateBoardCreation and
-- updateInviteDomains: one op for the workspace settings surface, one
-- key per write (the update_team pattern). Owner-only — the narrowest
-- of the three web gates (RLS admits admins too; the app never did).
create or replace function public.mcp_update_workspace(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_ws uuid := (p_arg->>'workspace_id')::uuid;
  v_domains text[];
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — PostgREST gives the web app its own JWT — and the
  -- acting user must be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'update_workspace', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Owners only (the app's rule for all three settings; RLS would also
  -- admit workspace admins — the op does not).
  if public.user_workspace_role(v_ws) is distinct from 'owner' then
    perform public.orb_raise('FORBIDDEN', 'workspace owners only', jsonb_build_object('entity', 'workspace'));
  end if;
  if p_arg ? 'name' then
    if nullif(left(btrim(p_arg->>'name'), 80), '') is null then
      perform public.orb_raise('VALIDATION', 'workspace name cannot be empty', jsonb_build_object('entity', 'workspace'));
    end if;
    update public.workspaces set name = left(btrim(p_arg->>'name'), 80) where id = v_ws;
  end if;
  if p_arg ? 'board_creation' then
    if p_arg->>'board_creation' not in ('admins', 'team_admins', 'everyone') then
      perform public.orb_raise('VALIDATION', 'invalid board creation policy', jsonb_build_object('entity', 'workspace'));
    end if;
    update public.workspaces set board_creation = p_arg->>'board_creation' where id = v_ws;
  end if;
  if p_arg ? 'invite_domains' then
    if jsonb_typeof(p_arg->'invite_domains') is distinct from 'array' then
      perform public.orb_raise('VALIDATION', 'invite domains must be a list', jsonb_build_object('entity', 'workspace'));
    end if;
    -- The web writer's cleaning, verbatim: trim, lowercase, strip one
    -- leading '@', drop empties, overlong (100) and malformed
    -- entries, keep first occurrences, cap at 50.
    select coalesce(array_agg(d order by ord), '{}'::text[]) into v_domains
    from (
      select d, min(seq) as ord
      from (
        select lower(regexp_replace(regexp_replace(
                 regexp_replace(x, '^\s+', ''), '\s+$', ''), '^@', '')) as d,
               seq
        from jsonb_array_elements_text(p_arg->'invite_domains') with ordinality as t(x, seq)
      ) cleaned
      where length(d) > 0 and length(d) <= 100
        and d ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
      group by d
      order by ord
      limit 50
    ) kept;
    update public.workspaces set invite_domains = v_domains where id = v_ws;
  end if;
  return jsonb_build_object('ok', true, 'data',
    coalesce((select jsonb_build_object(
               'workspace_id', w.id, 'name', w.name,
               'board_creation', w.board_creation,
               'invite_domains', to_jsonb(w.invite_domains))
             from public.workspaces w where w.id = v_ws), '{}'::jsonb));

end;
$$;

-- ── mcp_delete_workspace: NEW (no MCP tool yet) ──────────────────────────
-- The web's deleteWorkspace: the founding owner only (RLS admits any
-- owner; workspaces.owner_id names the one the app means), the 0069
-- deletion-safety preconditions with the counts in the error detail
-- (the DB trigger stays the guarantee — the op says it first, in
-- catalogue form), then the delete. The member ids ride the result
-- (outside 'data', so a future MCP tool never sees them) because the
-- cascade eats their rows — the web wrapper still needs them for the
-- token recap.
create or replace function public.mcp_delete_workspace(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_ws uuid := (p_arg->>'workspace_id')::uuid;
  v_members int;
  v_cards int;
  v_recap jsonb;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not exists (select 1 from public.workspaces w where w.id = v_ws) then
    perform public.orb_raise('NOT_FOUND', 'workspace not found or no access', jsonb_build_object('entity', 'workspace'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'delete_workspace', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The founding owner only (the web's owner_id check, narrower than
  -- the RLS delete policy on purpose).
  if p_user_id is distinct from (select w.owner_id from public.workspaces w where w.id = v_ws) then
    perform public.orb_raise('FORBIDDEN', 'only the workspace owner can delete it', jsonb_build_object('entity', 'workspace'));
  end if;
  -- Capture the members before the cascade deletes their rows.
  select coalesce(jsonb_agg(wm.user_id), '[]'::jsonb) into v_recap
  from public.workspace_members wm where wm.workspace_id = v_ws;
  -- Deletion safety (0069), said up front in catalogue form: other
  -- members would lose their boards and content with the workspace.
  select count(*) into v_members
  from public.workspace_members wm
  where wm.workspace_id = v_ws and wm.user_id <> p_user_id;
  if v_members > 0 then
    perform public.orb_raise('PRECONDITION',
      format('This workspace still has %s other member%s — remove them (or transfer ownership) before deleting; their boards and content would go with it',
             v_members, case when v_members = 1 then '' else 's' end),
      jsonb_build_object('entity', 'workspace', 'members', v_members));
  end if;
  -- The capsule (0060/0061): the cascade would hit the boards'
  -- delete guards mid-flight while they hold cards.
  select count(*) into v_cards
  from public.cards c
  join public.boards b on b.id = c.board_id
  where b.workspace_id = v_ws;
  if v_cards > 0 then
    perform public.orb_raise('PRECONDITION',
      format('Boards here still hold %s card%s — delete or purge those boards first (a board with cards deletes only after you confirm it explicitly)',
             v_cards, case when v_cards = 1 then '' else 's' end),
      jsonb_build_object('entity', 'workspace', 'cards', v_cards));
  end if;
  delete from public.workspaces where id = v_ws;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('workspace_id', v_ws, 'deleted', true),
    'recap_users', v_recap);

end;
$$;

-- ── mcp_revoke_invite: NEW (no MCP tool yet) ────────────────────────────
-- The web's revokeInvite: RLS is the whole rule (ws owners/admins may
-- delete, the invited address may not) — the op only turns a silent
-- zero-row delete into an honest NOT_FOUND.
create or replace function public.mcp_revoke_invite(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_invite uuid := (p_arg->>'invite_id')::uuid;
  v_ws uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Read under RLS: a caller who cannot see the invite cannot learn
  -- which workspace it belongs to either.
  select workspace_id into v_ws from public.workspace_invites where id = v_invite;
  if v_ws is null then
    perform public.orb_raise('NOT_FOUND', 'invite not found or no access', jsonb_build_object('entity', 'invite'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'revoke_invite', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  delete from public.workspace_invites where id = v_invite;
  if not found then
    perform public.orb_raise('NOT_FOUND', 'invite not found or no access', jsonb_build_object('entity', 'invite'));
  end if;
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('invite_id', v_invite, 'revoked', true));

end;
$$;

-- ── mcp_update_member_role: NEW (no MCP tool yet) ───────────────────────
-- The web's updateMemberRole: the owner tier is owner-managed (0105's
-- guard is the floor; the op says it as a catalogue error first), a
-- demotion never leaves the workspace ownerless, and a demoted owner
-- holding workspaces.owner_id hands it to a remaining owner — all
-- under the caller's own JWT, so the guard's owner check passes.
-- Promotions strip the person's board overrides (a leftover 'view'
-- from their member days would outrank the new role in
-- user_board_access), and the role_changed notification rides the
-- result for the web push fan-out.
create or replace function public.mcp_update_member_role(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_ws uuid := (p_arg->>'workspace_id')::uuid;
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
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'update_member_role', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if v_role not in ('owner', 'admin', 'member') then
    perform public.orb_raise('VALIDATION', 'invalid role', jsonb_build_object('entity', 'member'));
  end if;
  -- Nobody changes their own role here (leave or transfer instead).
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
  -- workspace go, so the role speaks for itself (RLS keeps the delete
  -- to the owner/admin tier the caller already proved).
  if v_role in ('owner', 'admin') then
    delete from public.board_access
    where user_id = v_user
      and board_id in (select b.id from public.boards b where b.workspace_id = v_ws);
  end if;
  -- The person learns their new role wherever they are.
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

-- ── membership cleanup ────────────────────────────────────────────────
-- When a membership row goes, that person's board overrides and team
-- seats in the workspace go with it, whichever writer removed the row.
-- A returning member starts fresh; the profile stays, so old @mentions
-- still name them. SECURITY DEFINER: the cleanup is part of the removal
-- itself, not a second write the actor has to be entitled to.
create or replace function public.clear_departed_member_access()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- A workspace delete cascades through here with its row already gone:
  -- the cascade owns that cleanup, and the team delete guard keeps its say.
  if not exists (select 1 from public.workspaces w where w.id = old.workspace_id) then
    return null;
  end if;
  delete from public.board_access ba using public.boards b
  where b.id = ba.board_id and b.workspace_id = old.workspace_id
    and ba.user_id = old.user_id;
  delete from public.team_members tm using public.teams t
  where t.id = tm.team_id and t.workspace_id = old.workspace_id
    and tm.user_id = old.user_id;
  return null;
end;
$$;

revoke all on function public.clear_departed_member_access() from public, anon, authenticated;

drop trigger if exists workspace_members_clear_access on public.workspace_members;
create trigger workspace_members_clear_access
  after delete on public.workspace_members
  for each row execute function public.clear_departed_member_access();

-- ── mcp_leave_workspace: NEW (no MCP tool yet) ──────────────────────────
-- The web's leaveWorkspace: self-service, so the membership delete is
-- the caller's own row (RLS admits it whatever the role). An owner may
-- leave when another owner remains — the workspaces.owner_id pointer
-- hands over under the caller's own JWT (they are still an owner at
-- that point, so the 0105 guard passes).
create or replace function public.mcp_leave_workspace(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_ws uuid := (p_arg->>'workspace_id')::uuid;
  v_role text;
  v_other_owner uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_role := public.user_workspace_role(v_ws);
  if v_role is null then
    perform public.orb_raise('NOT_FOUND', 'you are not a member of that workspace', jsonb_build_object('entity', 'workspace'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'leave_workspace', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- No ownerless workspaces: the last owner must transfer (or delete
  -- their account) instead.
  if v_role = 'owner' then
    select user_id into v_other_owner
    from public.workspace_members
    where workspace_id = v_ws and role = 'owner' and user_id <> p_user_id
    limit 1;
    if v_other_owner is null then
      perform public.orb_raise('PRECONDITION',
        'you''re the only owner — promote someone else first, or delete your account to remove the workspace entirely',
        jsonb_build_object('entity', 'workspace'));
    end if;
    -- The leaving owner may hold workspaces.owner_id — hand it over
    -- while they still hold the owner seat.
    if (select w.owner_id from public.workspaces w where w.id = v_ws) = p_user_id then
      update public.workspaces set owner_id = v_other_owner where id = v_ws;
    end if;
  end if;
  delete from public.workspace_members
  where workspace_id = v_ws and user_id = p_user_id;
  -- Their overrides and team seats in this workspace go with the
  -- membership (the trigger below).
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('workspace_id', v_ws, 'left', true));

end;
$$;

-- ── mcp_remove_member: NEW (no MCP tool yet) ───────────────────────────
-- The web's removeMember: admins may remove members, owners must be
-- demoted first (no non-owner boots an owner out, no ownerless
-- workspace) — the 0105 guard agrees, since the row is never
-- owner-tier by the time the delete runs.
create or replace function public.mcp_remove_member(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_ws uuid := (p_arg->>'workspace_id')::uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'remove_member', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Self-exit has its own op (the owner handover lives there).
  if v_user = p_user_id then
    perform public.orb_raise('VALIDATION', 'use leave workspace to remove yourself', jsonb_build_object('entity', 'member'));
  end if;
  if coalesce(public.user_workspace_role(v_ws), '') not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'only owners and admins can remove members', jsonb_build_object('entity', 'workspace'));
  end if;
  if not exists (select 1 from public.workspace_members
                 where workspace_id = v_ws and user_id = v_user) then
    perform public.orb_raise('NOT_FOUND', 'that person is not a member', jsonb_build_object('entity', 'member'));
  end if;
  if (select role from public.workspace_members
      where workspace_id = v_ws and user_id = v_user) = 'owner' then
    perform public.orb_raise('PRECONDITION', 'an owner must be demoted first', jsonb_build_object('entity', 'member'));
  end if;
  delete from public.workspace_members
  where workspace_id = v_ws and user_id = v_user;
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('workspace_id', v_ws, 'user_id', v_user, 'removed', true));

end;
$$;

-- ── mcp_set_board_access: NEW (no MCP tool yet) ─────────────────────────
-- The web's setBoardAccess: grant (edit/view) or clear (null) a
-- person's per-board override. No role gate of its own — the old TS
-- writer had none either: the board_access policies (0021, the
-- delegation trio) are the rule for every writer, and this op must not
-- narrow what a delegated board editor could still do through the web
-- fn. The notification rule is the old TS writer's, verbatim: a grant
-- notifies only when it is the person's FIRST way in (no override
-- before the write, and neither board owner nor workspace owner/admin),
-- computed BEFORE the write; a clear notifies only when the revoke
-- actually locked the person out (no override, no team grant, not the
-- board owner, no workspace owner/admin powers), computed AFTER it.
create or replace function public.mcp_set_board_access(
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
  if not exists (select 1 from public.boards b where b.id = v_board) then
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

-- Grants: revoke from public/anon (the default would grant public),
-- grant to the two roles that legitimately call these ops — the web
-- app (authenticated, PostgREST under the caller's JWT) and the edge
-- function's service_role (mcp_exec impersonates the PAT user first).
revoke execute on function public.mcp_update_workspace(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_update_workspace(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_delete_workspace(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_delete_workspace(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_revoke_invite(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_revoke_invite(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_update_member_role(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_update_member_role(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_leave_workspace(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_leave_workspace(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_remove_member(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_remove_member(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_set_board_access(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_set_board_access(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
