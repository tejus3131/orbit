-- 0146: read access is answered once per query, not once per row (card #340).
--
-- The read rules on board rows called user_board_access() for every row,
-- and 0142 made one call dearer (it resolves the person team first). The
-- rules now ask "which boards (workspaces) can I read?" once and match
-- rows against that set. The access rule itself is unchanged: the set is
-- built with account_board_access().

create function public.my_workspace_ids()
returns setof uuid
language sql
security definer
set search_path = public
stable
as $$
  select wm.workspace_id
  from public.workspace_members wm
  where wm.user_id = auth.uid()
$$;

-- Only boards in the caller's workspaces are asked about.
create function public.my_board_ids()
returns setof uuid
language sql
security definer
set search_path = public
stable
as $$
  select b.id
  from public.boards b
  where b.workspace_id in (select public.my_workspace_ids())
    and public.account_board_access(b.id, auth.uid()) is not null
$$;

alter policy cards_select_member on public.cards
  using (board_id in (select public.my_board_ids()));

alter policy lists_select_member on public.lists
  using (board_id in (select public.my_board_ids()) and deleted_at is null);

alter policy card_assignees_select on public.card_assignees
  using (exists (select 1 from public.cards c
                  where c.id = card_assignees.card_id
                    and c.board_id in (select public.my_board_ids())));

alter policy card_counters_select on public.card_counters
  using (exists (select 1 from public.cards c
                  where c.id = card_counters.card_id
                    and c.board_id in (select public.my_board_ids())));

alter policy card_tags_select on public.card_tags
  using (exists (select 1 from public.cards c
                  where c.id = card_tags.card_id
                    and c.board_id in (select public.my_board_ids())));

alter policy tags_select_member on public.tags
  using (workspace_id in (select public.my_workspace_ids()));

alter policy teams_select_members on public.teams
  using (workspace_id in (select public.my_workspace_ids()));

alter policy team_members_select_members on public.team_members
  using (user_id = auth.uid()
         or exists (select 1 from public.teams t
                     where t.id = team_members.team_id
                       and t.workspace_id in (select public.my_workspace_ids())));
