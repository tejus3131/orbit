-- 0112: the workspace owns its boards; access requires membership
-- (card #250, ADR-0024).
--
-- The rule: a board belongs to its workspace, and a person relates to a
-- board only through membership of that workspace. Every board right —
-- read, edit, delete, purge, mention, notification — starts with the
-- membership precondition. Within membership, the established ladder
-- stands unchanged (ADR-0024 keeps it): a personal override beats
-- everything, the creator pointer and the owner/admin roles give edit,
-- team grants fill the gap. What the ladder grants a member is exactly
-- what it granted before.
--
-- Consequences held by this migration:
--
--   * Membership is the precondition. A person who is not a member of
--     the board's workspace gets NULL from both access functions,
--     whatever the creator pointer, a board_access row or a team seat
--     say. The policies, the notification fan-outs and the definer ops
--     that state boards_select_member are rebuilt to the same rule.
--   * Relations never outlive membership. When a membership ends (leave,
--     removal, account deletion), the boards the departed person
--     created pass to the workspace's owner. The creator pointer is
--     provenance, not ownership: it names who made the board, and it
--     moves when their membership ends so it never outlives it.
--   * A current member who created a board keeps today's creator rights:
--     edit unless a personal override says otherwise, and delete.
--   * Account deletion keeps the boards. boards.owner_id's ON DELETE
--     CASCADE (0001) is replaced with ON DELETE SET NULL — deleting a
--     profile may never delete a workspace's boards. The membership
--     cascade (workspace_members.user_id) plus the handover below give
--     those boards to the workspace's owner in the same statement, so
--     the pointer is never left dangling for long; where it is (a
--     workspace nobody can own), the workspace itself is going away.

-- ── the access functions: membership is the precondition ──────────────────

-- user_board_access: latest definition 0023_teams_org_numbers_workspace.sql.
-- SECURITY DEFINER contract, stated here because the function is the one
-- place the ladder lives (requirement of every definer rewrite):
--   * Visibility: reads public.boards, public.board_access,
--     public.board_team_access, public.team_members and
--     public.workspace_members as the definer — policy expressions call
--     it, so it must not recurse through RLS.
--   * Scope: answers for the JWT subject (auth.uid()) only, one board.
--   * Writes: none. The function is a read.
--   * The ladder, for a MEMBER of the board's workspace: a personal
--     override (board_access) beats everything; then the creator pointer
--     (boards.owner_id) gives edit; then the workspace owner/admin role
--     gives edit; then team grants (view, or edit if any team has edit).
--     A non-member gets NULL from every branch — membership is the
--     precondition, not one rung among the rest.
create or replace function public.user_board_access(p_board_id uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select
    case
      when wm.user_id is null then null
      when ba.access is not null then ba.access
      when b.owner_id = auth.uid() then 'edit'
      when wm.role in ('owner', 'admin') then 'edit'
      when tg.access is not null then tg.access
      else null
    end
  from public.boards b
  left join public.workspace_members wm
    on wm.workspace_id = b.workspace_id and wm.user_id = auth.uid()
  left join public.board_access ba
    on ba.board_id = b.id and ba.user_id = auth.uid()
  left join (
    select bta.board_id,
           case when bool_or(bta.access = 'edit') then 'edit' else 'view' end as access
      from public.board_team_access bta
      join public.team_members tm
        on tm.team_id = bta.team_id and tm.user_id = auth.uid()
     group by bta.board_id
  ) tg on tg.board_id = b.id
  where b.id = p_board_id
  limit 1
$$;

-- user_board_access_for: latest definition 0111_scope_notification_writes.sql.
-- The recipient-side twin of the ladder above. SECURITY DEFINER contract,
-- unchanged in shape from 0111 plus the membership precondition:
--   * Visibility: the same tables as user_board_access, as the definer.
--   * Scope: answers for the GIVEN user on one board, but only for a
--     caller who can see the board themselves (the 0111 rule — the
--     notification insert policy reads it under the writer's JWT).
--   * Writes: none.
--   * The ladder: identical to user_board_access, evaluated for
--     p_user_id. A non-member of the board's workspace gets NULL,
--     whatever the pointer or the grant rows say.
create or replace function public.user_board_access_for(p_board_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select
    case
      when wm.user_id is null then null
      when ba.access is not null then ba.access
      when b.owner_id = p_user_id then 'edit'
      when wm.role in ('owner', 'admin') then 'edit'
      when tg.access is not null then tg.access
      else null
    end
  from public.boards b
  left join public.workspace_members wm
    on wm.workspace_id = b.workspace_id and wm.user_id = p_user_id
  left join public.board_access ba
    on ba.board_id = b.id and ba.user_id = p_user_id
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

-- ── the board policies: the same rule at the row level ────────────────────

-- boards_select_member: latest definition 0007_boards_select_owner.sql.
-- The owner clause exists for the insert-with-returning RLS gap (0007:
-- user_board_access cannot see the row mid-insert, so the creator's own
-- RETURNING read needs it). The rule adds the membership precondition to
-- that clause: the pointer proves creation, membership proves the
-- relation. user_board_access carries the precondition for everyone else.
drop policy if exists boards_select_member on public.boards;
create policy boards_select_member on public.boards
  for select using (
    (
      owner_id = auth.uid()
      and exists (
        select 1 from public.workspace_members wm
        where wm.workspace_id = boards.workspace_id
          and wm.user_id = auth.uid()
      )
    )
    or public.user_board_access(id) is not null
  );

-- boards_delete_admin: latest definition 0004_workspaces.sql. Delete is a
-- creator right and a workspace-owner right: a member creator keeps it,
-- the owner tier keeps it, and a creator who is no longer a member loses
-- it with the membership.
drop policy if exists boards_delete_admin on public.boards;
create policy boards_delete_admin on public.boards
  for delete using (
    (
      owner_id = auth.uid()
      and exists (
        select 1 from public.workspace_members wm
        where wm.workspace_id = boards.workspace_id
          and wm.user_id = auth.uid()
      )
    )
    or public.user_workspace_role(workspace_id) in ('owner', 'admin')
  );

-- ── the fan-out helpers: the audience is who the ladder says it is ────────

-- chat_audience_level: latest definition 0110_chat_prefs_read_scope.sql.
-- The audience check now reads the ladder itself (user_board_access_for)
-- instead of restating it branch by branch: one rule, one place, and the
-- membership precondition comes with it. The caller-visibility rule of
-- 0110 is unchanged.
create or replace function public.chat_audience_level(
  p_board_id uuid,
  p_card_id uuid,           -- null: the board chat's level; set: the card's
  p_user_id uuid
) returns text
language sql
security definer
set search_path = 'public'
stable
as $$
  select cp.level
  from public.chat_prefs cp
  where cp.user_id = p_user_id
    and cp.scope_type = (case when p_card_id is null then 'board' else 'card' end)
    and cp.scope_id = coalesce(p_card_id, p_board_id)
    -- the caller can see the board whose chat is being written
    and public.user_board_access(p_board_id) is not null
    and (p_card_id is null or exists (
          select 1 from public.cards c
           where c.id = p_card_id and c.board_id = p_board_id))
    -- and only the audience is in scope: people whose access the ladder
    -- confirms — members first (ADR-0024 makes membership the
    -- precondition, so the ladder's answer is the whole test)
    and public.user_board_access_for(p_board_id, p_user_id) is not null
$$;

revoke execute on function public.chat_audience_level(uuid, uuid, uuid) from public, anon;
grant  execute on function public.chat_audience_level(uuid, uuid, uuid) to authenticated, service_role;

-- notify_chat_mentions (0111, the chat twin) needs no rewrite here:
-- both its audience and its withheld set enumerate workspace_members,
-- so membership is already the precondition of every branch it states.

-- notify_card_description_mentions: latest definition 0111 (0110's fan-out
-- with the card-belongs-to-board check). One change: the accessible set
-- reads the ladder (user_board_access_for) instead of restating its
-- branches, so a mention never notifies someone the ladder excludes —
-- a non-member of the board's workspace, whatever the pointer or the
-- grant rows say.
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
      -- The ladder is the whole test (ADR-0024): the mention notifies
      -- exactly the people user_board_access_for says can see the board
      -- — members, by the precondition, with the rungs as before.
      select a.uid, a.is_direct, a.is_team,
             coalesce(public.chat_audience_level(p_board_id, p_card_id, a.uid),
                      'mentions_team') as level
      from audience a
      where public.user_board_access_for(p_board_id, a.uid) is not null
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

-- ── the definer ops: visibility restated to the rule ──────────────────────

-- mcp_set_board_access: latest definition 0111. As definer, row
-- visibility is stated here (boards_select_member): a caller sees the
-- board when the ladder says so, or when they created it AS A MEMBER.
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
                   and (
                     (b.owner_id = auth.uid()
                      and exists (select 1 from public.workspace_members wm
                                  where wm.workspace_id = b.workspace_id
                                    and wm.user_id = auth.uid()))
                     or public.user_board_access(b.id) is not null
                   )) then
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

-- mcp_set_board_team_access: latest definition 0111, with the same
-- visibility restatement.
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
                   and (
                     (b.owner_id = auth.uid()
                      and exists (select 1 from public.workspace_members wm
                                  where wm.workspace_id = b.workspace_id
                                    and wm.user_id = auth.uid()))
                     or public.user_board_access(b.id) is not null
                   )) then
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

-- mcp_resolve_access_request: latest definition 0111, with the same
-- visibility restatement.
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
                   and (
                     (b.owner_id = auth.uid()
                      and exists (select 1 from public.workspace_members wm
                                  where wm.workspace_id = b.workspace_id
                                    and wm.user_id = auth.uid()))
                     or public.user_board_access(b.id) is not null
                   )) then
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

-- ── the mention probe and the purge path ──────────────────────────────────

-- mcp_check_mention_access: latest definition 0097_error_catalogue.sql.
-- blocked_users inverts the ladder: someone is blocked when the ladder
-- gives them nothing — which, since ADR-0024, starts with membership.
create or replace function public.mcp_check_mention_access(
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
       or not public.mcp_op_ok(p_ws_ops, 'check_mention_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'blocked_users', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', x::uuid,
        'name', (select pr.display_name from public.profiles pr where pr.id = x::uuid)
      ) order by x)
      from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
      where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        -- The ladder inverted (ADR-0024): no membership, or a member
        -- with no override, no creator pointer, no owner/admin role and
        -- no team grant reaching them.
        and not exists (
          select 1 from public.workspace_members wm
          join public.boards b on b.id = v_board_id and b.workspace_id = wm.workspace_id
          where wm.user_id = x::uuid)
        and not exists (select 1 from public.board_access ba
                        where ba.board_id = v_board_id and ba.user_id = x::uuid)
        and (select b.owner_id from public.boards b where b.id = v_board_id) is distinct from x::uuid
        and not exists (
          select 1 from public.workspace_members wm
          join public.boards b on b.id = v_board_id and b.workspace_id = wm.workspace_id
          where wm.user_id = x::uuid and wm.role in ('owner', 'admin'))
        and not exists (
          select 1 from public.team_members tm
          join public.board_team_access bta on bta.team_id = tm.team_id
          where bta.board_id = v_board_id and tm.user_id = x::uuid)
    ), '[]'::jsonb),
    'blocked_teams', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team_id', x::uuid,
        'name', (select t.name from public.teams t where t.id = x::uuid)
      ) order by x)
      from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
      where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and exists (select 1 from public.teams t where t.id = x::uuid and t.deactivated_at is null)
        and not exists (select 1 from public.board_team_access bta
                        where bta.board_id = v_board_id and bta.team_id = x::uuid)
    ), '[]'::jsonb),
    'can_grant',
      public.user_is_workspace_admin_of_board(v_board_id)
      or coalesce((select b.access_delegation from public.boards b where b.id = v_board_id), false),
    'can_request', true
  ));

end;
$$;

-- purge_board: latest definition 0097_error_catalogue.sql. The purge right
-- is the delete right: the member creator or the workspace owner/admin.
create or replace function public.purge_board(p_board_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws    uuid;
  v_owner uuid;
  v_cards bigint;
begin
  if p_board_id is null or auth.uid() is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  select b.workspace_id, b.owner_id into v_ws, v_owner
  from public.boards b where b.id = p_board_id;
  if v_ws is null then perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board')); end if;
  if not (
       (v_owner = auth.uid()
        and exists (select 1 from public.workspace_members wm
                    where wm.workspace_id = v_ws and wm.user_id = auth.uid()))
       or coalesce(public.user_workspace_role(v_ws), '') in ('owner', 'admin')
     ) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;

  select count(*) into v_cards from public.cards c where c.board_id = p_board_id;

  perform set_config('orbit.purge', 'on', true);
  delete from public.boards where id = p_board_id;
  if not found then perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board')); end if;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'board_id', p_board_id, 'purged', true, 'cards_deleted', v_cards
  ));
end;
$$;

-- ── the column guard: one internal writer, nothing a client can set ───────

-- guard_board_columns: latest definition 0093_board_column_guards.sql.
-- owner_id still never changes for any client. Two internal writers
-- are allowed, both structural, not client-reachable:
--   * The account-deletion unlink. The FK below (ON DELETE SET NULL)
--     detaches a board from a profile being deleted, and that
--     referential action is the only writer of NULL — it runs inside
--     trigger processing (pg_trigger_depth() > 1), where a client's
--     direct UPDATE can never be (depth 1); the only other
--     trigger-nested writer is the handover, which never writes NULL
--     and carries its own allowance. The membership cascade hands the
--     unlinked board to the workspace owner in the same statement, so
--     the NULL never commits.
--   * The departed-member handover (below): the update must run AS the
--     role that owns the handover trigger function (clients connect as
--     authenticated; a session flag they can set opens nothing on its
--     own), inside the handover's own flag window, and the new owner
--     must be the board's workspace owner — or, when the departed
--     member held that pointer, another owner-tier member of the
--     workspace. A workspace owner/admin keeps the access_delegation
--     rule unchanged.
create or replace function public.guard_board_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_handover_role text;
begin
  if new.owner_id is distinct from old.owner_id then
    if new.owner_id is null and pg_trigger_depth() > 1 then
      return new;
    end if;
    select p.rolname into v_handover_role
    from pg_catalog.pg_proc f
    join pg_catalog.pg_roles p on p.oid = f.proowner
    where f.oid = 'public.clear_departed_member_access()'::pg_catalog.regprocedure;
    if v_handover_role is not null
       and current_user = v_handover_role
       and current_setting('orbit.board_owner_handover', true) = 'on'
       and (
         new.owner_id = (select w.owner_id from public.workspaces w
                         where w.id = old.workspace_id)
         or exists (
           select 1
           from public.workspace_members wm
           where wm.workspace_id = old.workspace_id
             and wm.user_id = new.owner_id
             and wm.role = 'owner'
             and (select w.owner_id from public.workspaces w
                  where w.id = old.workspace_id) = old.owner_id
         )
       ) then
      return new;
    end if;
    raise exception 'boards.owner_id cannot change'
      using errcode = 'insufficient_privilege';
  end if;
  -- old.workspace_id: 0092 already pins it, so it is the board's
  -- workspace either way.
  if new.access_delegation is distinct from old.access_delegation
     and auth.uid() is not null
     and coalesce(public.user_workspace_role(old.workspace_id), '') not in ('owner', 'admin') then
    raise exception 'boards.access_delegation can only be changed by a workspace owner or admin'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

-- ── the departed-member cleanup: relations end, boards stay ──────────────

-- clear_departed_member_access: latest definition 0108 (0112 extends it).
-- SECURITY DEFINER contract, stated here because the function writes:
--   * Visibility: reads public.workspaces, public.boards,
--     public.board_access, public.teams and public.team_members as the
--     definer — the cleanup is part of the removal itself, not a second
--     write the actor has to be entitled to.
--   * Trigger use only: EXECUTE stays revoked from public, anon and
--     authenticated (0108); the function never runs outside the
--     workspace_members delete trigger.
--   * Writes, per departed (workspace, person): the person's board
--     overrides in the workspace go (0108); their team seats in the
--     workspace go (0108); and the boards they created in the
--     workspace pass to the workspace's owner — the leave path has
--     already moved workspaces.owner_id by the time this runs, and a
--     removal that did not (or the departed person still holding the
--     pointer) falls back to another owner-tier member. When no member
--     can take the boards (the workspace is on its way out with its
--     owner), the handover waits: the workspace delete cascade owns
--     those boards.
--   * A returning member starts fresh: nothing here gives anything
--     back — the overrides and seats are gone, and the creator pointer
--     names the workspace's owner.
create or replace function public.clear_departed_member_access()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_owner uuid;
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
  -- The boards the departed person created pass to the workspace's
  -- owner (ADR-0024: the creator pointer is provenance, never
  -- ownership, and provenance never outlives membership). Boards the
  -- account-deletion path just unlinked (owner_id NULL, the FK below)
  -- are adopted by the same move. The flag window is what the column
  -- guard above allows — and only together with this function's
  -- definer role.
  select w.owner_id into v_new_owner
  from public.workspaces w where w.id = old.workspace_id;
  if v_new_owner = old.user_id then
    select wm.user_id into v_new_owner
    from public.workspace_members wm
    where wm.workspace_id = old.workspace_id
      and wm.role = 'owner'
      and wm.user_id <> old.user_id
    order by wm.created_at
    limit 1;
  end if;
  if v_new_owner is not null and v_new_owner is distinct from old.user_id then
    perform set_config('orbit.board_owner_handover', 'on', true);
    update public.boards b
    set owner_id = v_new_owner
    where b.workspace_id = old.workspace_id
      and (b.owner_id = old.user_id or b.owner_id is null);
    perform set_config('orbit.board_owner_handover', '', true);
  end if;
  return null;
end;
$$;

revoke all on function public.clear_departed_member_access() from public, anon, authenticated;

-- ── the foreign key: account deletion keeps the boards ───────────────────

-- owner_id becomes nullable for exactly one writer: the profile delete
-- itself (ON DELETE SET NULL, the 0011 treatment for provenance columns).
-- No client surface writes NULL — the column guard above refuses every
-- change but the handover, and the handover always sets a member. The
-- membership cascade plus the handover give the unlinked boards their
-- new owner in the same statement, so the transient NULL never commits.
alter table public.boards alter column owner_id drop not null;
alter table public.boards drop constraint boards_owner_id_fkey;
alter table public.boards
  add constraint boards_owner_id_fkey
  foreign key (owner_id) references public.profiles (id) on delete set null;

-- ── the backfill: boards whose creator is not a member pass over ─────────

-- Same move as the trigger, for the rows that already exist: a board
-- whose creator is no longer a member of its workspace passes to the
-- workspace's owner. The flag window is the migration's own (the
-- migration role owns the handover function), and the guard's new-owner
-- check accepts exactly this shape.
select set_config('orbit.board_owner_handover', 'on', true);
update public.boards b
set owner_id = w.owner_id
from public.workspaces w
where b.workspace_id = w.id
  and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = b.workspace_id and wm.user_id = b.owner_id
  );
select set_config('orbit.board_owner_handover', '', true);

-- ── the cleanup: relations exist only for members ────────────────────────

-- A personal override or a team seat is a relation between a member and
-- something the workspace owns. Rows without that membership grant
-- nothing under the rule above, so they are removed. Someone who joins
-- again is granted afresh.
delete from public.board_access ba
using public.boards b
where b.id = ba.board_id
  and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = b.workspace_id and wm.user_id = ba.user_id
  );

delete from public.team_members tm
using public.teams t
where t.id = tm.team_id
  and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = t.workspace_id and wm.user_id = tm.user_id
  );
