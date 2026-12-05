-- 0129: rt v2 — access removal raises topic versions (card #284, ADR-0030
-- D5, ADR-0030 rules A4). RFC § Topic versions.
--
-- 0128 built the version table and the receive gate: a missing row reads
-- as version 1 (coalesce), so `board:<id>:1` is the live topic today. This
-- migration is the sanctioned version-writer (A4): when anything removes a
-- user's read access — whatever the writer (web, MCP, direct SQL, cascade)
-- — the transaction that removes it also bumps every affected topic's
-- version, so the removed user's already-joined channel stops passing the
-- gate, and a data-less `rotate` notice on the OLD topic name tells
-- still-authorized clients to re-read the version and rejoin.
--
-- The access ladder's full dependency set (read from 0112's
-- user_board_access / user_board_access_for and 0004:84's
-- user_workspace_role) is exactly five tables. One AFTER row trigger per
-- removal path on those five covers every writer:
--
--   * workspace_members — DELETE, and the demoting role change
--     (owner/admin → member, which strips the edit-everywhere rung):
--     the workspace topic AND the relay topic AND every board in the
--     workspace (the D3 workspace counter does not exist yet — RT05 — so
--     the board sweep rides workspace_owns_boards, 0112). The sweep is
--     deliberately coarse: the ladder is per-user, so the removal
--     transaction cannot cheaply name the boards the departed member
--     could see; rotating a board they never saw is harmless (remaining
--     members rejoin at the same new version).
--   * board_access — DELETE, and the grant reduction (edit → view).
--   * board_team_access — DELETE, and the grant reduction (edit → view).
--   * team_members — DELETE (the departed seat loses the team's grants).
--   * boards — owner_id change (the departed-member handover, 0112).
--
-- The cascades make the rest of the card's matrix fall out of these five:
--   * teams DELETE cascades board_team_access rows (and team_members
--     rows), firing those triggers — the granted boards rotate.
--   * account deletion cascades workspace_members, board_access and
--     team_members off the profile, and the 0112 handover updates
--     boards.owner_id — every path above fires inside the one statement.
--   * a workspace or board DELETE cascades the membership rows too, but
--     the scope is already gone: the bump helper skips a dead scope (the
--     0032 pattern), so no version row is ever created for a topic that
--     no longer exists.
--
-- Granting never bumps: there is no INSERT trigger, and the UPDATE
-- triggers fire only on the reducing transition (edit → view;
-- owner/admin → member). A re-grant of the same level updates nothing
-- the WHEN clause admits.
--
-- Presence and relay version too (D5): the same paths bump 'presence'
-- (presence-board-<boardId>) and 'relay' (ws-relay-<workspaceId>) scope
-- rows in realtime_topic_versions. The browser-channel grammar stays
-- UNVERSIONED in this migration — 0102's realtime_topic_allows still
-- admits the exact unversioned names, so flag-off behaviour is unchanged
-- (A7). The versioned client join (presence-board-<id>:<v>) is the
-- stacked PR b; this PR stores and rotates the versions only.

-- ── the version table learns the presence/relay scopes (D5) ───────────

alter table public.realtime_topic_versions
  drop constraint realtime_topic_versions_scope_check;
alter table public.realtime_topic_versions
  add constraint realtime_topic_versions_scope_check
  check (scope in ('board', 'workspace', 'user', 'presence', 'relay'));

-- The version rows of a presence or relay scope are readable by exactly
-- the audience the browser gate admits for that scope — the same test the
-- data scopes use, so part b's client can read the version it must join.
drop policy if exists realtime_topic_versions_read on public.realtime_topic_versions;
create policy realtime_topic_versions_read on public.realtime_topic_versions
  for select
  to authenticated
  using (
    (scope = 'board' and public.user_board_access(scope_id) is not null)
    or (scope = 'workspace' and public.user_workspace_role(scope_id) is not null)
    or (scope = 'user' and scope_id = auth.uid())
    or (scope = 'presence' and public.user_board_access(scope_id) is not null)
    or (scope = 'relay' and public.user_workspace_role(scope_id) is not null)
  );

-- ── the team-grant lookup ──────────────────────────────────────────────
-- The team_members trigger resolves the team's granted boards by team_id;
-- the table's only index is the (board_id, team_id) PK (0023).

create index if not exists board_team_access_team_idx
  on public.board_team_access (team_id);

-- ── the bump: upsert the version, rotate the old topic ─────────────────
-- SECURITY DEFINER (pinned search_path): the bump is part of the removal
-- itself, not a second write the actor has to be entitled to — the same
-- contract as clear_departed_member_access (0108) and bump_board_revision
-- (0032). Trigger-only: EXECUTE is revoked below.
--
-- The upsert lands at 2 when no row exists: a missing row READS as
-- version 1 (0128's coalesce), so the first bump must move the current
-- version to 2 or the old topic would still pass the gate. (The card
-- sketch's "insert with 1" would leave the first removal un-revoked —
-- the acceptance criterion "the removed user's join on the old topic
-- name is refused" decides this.)
--
-- A3: the rotate send is exception-guarded — a failed send never fails
-- the write. The payload is the bare marker; realtime.send itself adds
-- the message id, and no row data is ever included (A2).
create or replace function public.rt_bump_topic_version(p_scope text, p_scope_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old   bigint;
  v_topic text;
begin
  if p_scope_id is null
     or p_scope not in ('board', 'workspace', 'presence', 'relay') then
    return;
  end if;

  -- A dead scope (a workspace or board DELETE cascading the membership
  -- rows) has no topic left to rotate: skip, the 0032 pattern — no
  -- version row is created for a scope that no longer exists at bump
  -- time.
  if (p_scope in ('board', 'presence')
        and not exists (select 1 from public.boards b where b.id = p_scope_id))
     or (p_scope in ('workspace', 'relay')
        and not exists (select 1 from public.workspaces w where w.id = p_scope_id)) then
    return;
  end if;

  insert into public.realtime_topic_versions as tv (scope, scope_id, version)
  values (p_scope, p_scope_id, 2)
  on conflict (scope, scope_id)
    do update set version = tv.version + 1
  returning version - 1 into v_old;

  v_topic := case p_scope
    when 'board'     then 'board:' || p_scope_id || ':' || v_old
    when 'workspace' then 'workspace:' || p_scope_id || ':' || v_old
    when 'presence'  then 'presence-board-' || p_scope_id
    when 'relay'     then 'ws-relay-' || p_scope_id
  end;

  begin
    perform realtime.send(
      jsonb_build_object('type', 'rotate'), 'rotate', v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;
end;
$$;

revoke all on function public.rt_bump_topic_version(text, uuid)
  from public, anon, authenticated;

-- ── the trigger: one function, five tables ─────────────────────────────
create or replace function public.rt_access_revoked_bump()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws    uuid;
  v_board uuid;
begin
  case TG_TABLE_NAME
    when 'board_access', 'board_team_access' then
      v_board := coalesce(new.board_id, old.board_id);
      perform public.rt_bump_topic_version('board', v_board);
      perform public.rt_bump_topic_version('presence', v_board);
    when 'team_members' then
      -- The departed seat loses every board the team was granted.
      for v_board in
        select bta.board_id from public.board_team_access bta
        where bta.team_id = old.team_id
      loop
        perform public.rt_bump_topic_version('board', v_board);
        perform public.rt_bump_topic_version('presence', v_board);
      end loop;
    when 'workspace_members' then
      v_ws := coalesce(new.workspace_id, old.workspace_id);
      perform public.rt_bump_topic_version('workspace', v_ws);
      perform public.rt_bump_topic_version('relay', v_ws);
      -- The workspace owns its boards (0112): every board topic rotates
      -- with the membership, and each board's presence topic with it.
      for v_board in
        select b.id from public.boards b where b.workspace_id = v_ws
      loop
        perform public.rt_bump_topic_version('board', v_board);
        perform public.rt_bump_topic_version('presence', v_board);
      end loop;
    when 'boards' then
      -- The departed-member handover (0112): the board's creator pointer
      -- moves, the old pointer holder's creator rung dies with it.
      perform public.rt_bump_topic_version('board', new.id);
      perform public.rt_bump_topic_version('presence', new.id);
  end case;
  return null;
end;
$$;

revoke all on function public.rt_access_revoked_bump()
  from public, anon, authenticated;

-- board_access: removal, or the grant reduced (edit → view).
drop trigger if exists rt_revocation_board_access_delete on public.board_access;
create trigger rt_revocation_board_access_delete
  after delete on public.board_access
  for each row execute function public.rt_access_revoked_bump();

drop trigger if exists rt_revocation_board_access_reduce on public.board_access;
create trigger rt_revocation_board_access_reduce
  after update on public.board_access
  for each row
  when (old.access = 'edit' and new.access = 'view')
  execute function public.rt_access_revoked_bump();

-- board_team_access: the same two shapes.
drop trigger if exists rt_revocation_board_team_access_delete on public.board_team_access;
create trigger rt_revocation_board_team_access_delete
  after delete on public.board_team_access
  for each row execute function public.rt_access_revoked_bump();

drop trigger if exists rt_revocation_board_team_access_reduce on public.board_team_access;
create trigger rt_revocation_board_team_access_reduce
  after update on public.board_team_access
  for each row
  when (old.access = 'edit' and new.access = 'view')
  execute function public.rt_access_revoked_bump();

-- team_members: only the seat's end changes what the ladder answers
-- (a role change inside the team never touches board access).
drop trigger if exists rt_revocation_team_members_delete on public.team_members;
create trigger rt_revocation_team_members_delete
  after delete on public.team_members
  for each row execute function public.rt_access_revoked_bump();

-- workspace_members: the membership ends, or the demotion strips the
-- edit-everywhere rung (owner/admin → member). A promotion grants; it
-- never bumps.
drop trigger if exists rt_revocation_workspace_members_delete on public.workspace_members;
create trigger rt_revocation_workspace_members_delete
  after delete on public.workspace_members
  for each row execute function public.rt_access_revoked_bump();

drop trigger if exists rt_revocation_workspace_members_demote on public.workspace_members;
create trigger rt_revocation_workspace_members_demote
  after update on public.workspace_members
  for each row
  when (old.role in ('owner', 'admin') and new.role = 'member')
  execute function public.rt_access_revoked_bump();

-- boards: the creator-pointer handover (0112). The guard (0093/0112)
-- keeps every other owner_id change impossible, so this trigger fires
-- only inside a real handover.
drop trigger if exists rt_revocation_boards_handover on public.boards;
create trigger rt_revocation_boards_handover
  after update on public.boards
  for each row
  when (old.owner_id is distinct from new.owner_id)
  execute function public.rt_access_revoked_bump();
