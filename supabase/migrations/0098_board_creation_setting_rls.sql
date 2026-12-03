-- 0098: board creation follows the workspace's setting at the database
-- layer (card #221).
--
-- boards_insert_member (0004) admitted any member; workspaces.board_creation
-- (0024) was enforced only by the web server function (createBoard) and
-- mcp_create_board. RLS is the only security gate (L0), so the rule moves
-- into the insert policy and now binds every writer: PostgREST under the
-- caller's JWT, the MCP per-op functions under the caller's RLS context
-- (ADR-5), and direct SQL.
--
-- The predicate is the same one the app checks: workspace owners/admins
-- always; otherwise a member when the setting is 'everyone', or when it
-- is 'team_admins' and the member admins a team in that workspace
-- (deactivated teams included — the app's two checks count them too).
--
-- user_can_create_boards() is security definer so the policy can read
-- workspaces.board_creation and team_members without recursing through
-- their own RLS (the user_workspace_role pattern, 0004). Membership is
-- still required for the member-tier arms — 'everyone' means every
-- member, not every account. Web and MCP keep their pre-checks for
-- their friendlier errors; the policy is the enforcement.
create or replace function public.user_can_create_boards(p_workspace_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select
    public.user_workspace_role(p_workspace_id) in ('owner', 'admin')
    or (
      public.user_workspace_role(p_workspace_id) is not null
      and (
        (select w.board_creation from public.workspaces w where w.id = p_workspace_id)
          = 'everyone'
        or (
          (select w.board_creation from public.workspaces w where w.id = p_workspace_id)
            = 'team_admins'
          and exists (
            select 1
            from public.team_members tm
            join public.teams t on t.id = tm.team_id
            where t.workspace_id = p_workspace_id
              and tm.user_id = auth.uid()
              and tm.role = 'admin'
          )
        )
      )
    );
$$;

revoke execute on function public.user_can_create_boards(uuid) from public, anon;
grant execute on function public.user_can_create_boards(uuid) to authenticated, service_role;

drop policy boards_insert_member on public.boards;
create policy boards_insert_member on public.boards
  for insert with check (
    owner_id = auth.uid()
    and workspace_id is not null
    and public.user_can_create_boards(workspace_id)
  );
