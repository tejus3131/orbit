-- 0092: a board's and a team's workspace cannot change (card #239).
--
-- Access to everything under a board or a team is derived from its
-- workspace_id. Nothing in the app or the MCP surface moves a board or
-- a team, so the database holds that as a rule for every writer,
-- privileged ones included. A future move feature ships its own
-- migration with its own authorization.
--
-- Existing rows are not touched. NULL -> value is refused too: 0004
-- backfilled boards.workspace_id and inserts require it, so no writer
-- has a reason to fill one in afterwards.
create or replace function public.guard_workspace_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '%.workspace_id cannot change', tg_table_name
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger boards_workspace_guard
  before update on public.boards
  for each row
  when (old.workspace_id is distinct from new.workspace_id)
  execute function public.guard_workspace_id();

create trigger teams_workspace_guard
  before update on public.teams
  for each row
  when (old.workspace_id is distinct from new.workspace_id)
  execute function public.guard_workspace_id();
