-- 0093: a board's owner never changes, and boards.access_delegation is
-- a workspace owner/admin setting (card #240).
--
-- owner_id is set at creation and never reassigned. Nothing in the app,
-- the MCP surface, or the database writes it after the insert, and the
-- account-deletion path already has its shape: the owner_id foreign key
-- is ON DELETE CASCADE (0001, audited with 0011 — audit columns go NULL,
-- owned content goes with the account), so no FK action rewrites it
-- either. The database holds the rule for every writer, privileged ones
-- included, 0092-style. A future ownership-transfer feature ships its
-- own migration with its own authorization.
--
-- access_delegation decides who may grant access to a board (0021).
-- The web path (updateBoard) and mcp_update_board already gate it to
-- workspace owners/admins; the database holds the same rule for
-- every writer that carries an acting user. A maintenance role with no
-- JWT subject keeps its write: the rule is about who is acting, such a
-- role is inside the trust boundary (it bypasses RLS by definition),
-- and the pgTAP fixtures rely on it. Scripts that need to act as a
-- user set request.jwt.claims — that is what mcp_exec does.
create or replace function public.guard_board_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.owner_id is distinct from old.owner_id then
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

create trigger boards_column_guard
  before update on public.boards
  for each row
  execute function public.guard_board_columns();
