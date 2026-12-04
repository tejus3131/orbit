-- 0105: column and role rules the database holds for every writer
-- (card #245), in the style of 0092 and 0093.
--
--   * A list stays on its board, a chat message in its chat, a comment on
--     its card and a tag in its workspace. No surface moves them.
--   * The workspace owner tier and workspaces.owner_id are managed by a
--     workspace owner. The creator takes the first owner seat, anyone may
--     leave, and a role with no acting user (maintenance, test fixtures)
--     keeps its write, as in 0093.
create or replace function public.guard_immutable_board_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '%.board_id cannot change', tg_table_name
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger lists_board_id_guard
  before update on public.lists
  for each row
  when (old.board_id is distinct from new.board_id)
  execute function public.guard_immutable_board_id();

create trigger board_messages_board_id_guard
  before update on public.board_messages
  for each row
  when (old.board_id is distinct from new.board_id)
  execute function public.guard_immutable_board_id();

create or replace function public.guard_immutable_card_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '%.card_id cannot change', tg_table_name
    using errcode = 'insufficient_privilege';
end;
$$;

create trigger card_comments_card_id_guard
  before update on public.card_comments
  for each row
  when (old.card_id is distinct from new.card_id)
  execute function public.guard_immutable_card_id();

create or replace function public.guard_workspace_member_role()
returns trigger
language plpgsql
-- Definer: the creator seating themselves is not yet a member, so the
-- workspace row they own has to be read past its own policies.
security definer
set search_path = ''
as $$
declare
  v_workspace uuid;
  v_touches_owner boolean;
begin
  if tg_op = 'DELETE' then
    v_workspace := old.workspace_id;
    -- Leaving is the person's own act; a cascade from deleting the
    -- workspace itself finds no workspace row and passes.
    v_touches_owner := old.role = 'owner'
      and old.user_id is distinct from auth.uid()
      and exists (select 1 from public.workspaces w where w.id = old.workspace_id);
  elsif tg_op = 'INSERT' then
    v_workspace := new.workspace_id;
    -- The creator takes the first owner seat of the workspace they own.
    v_touches_owner := new.role = 'owner'
      and not (new.user_id is not distinct from auth.uid()
               and exists (select 1 from public.workspaces w
                           where w.id = new.workspace_id and w.owner_id = auth.uid()));
  else
    v_workspace := old.workspace_id;
    v_touches_owner := 'owner' in (old.role, new.role)
      and (new.role is distinct from old.role
           or new.user_id is distinct from old.user_id
           or new.workspace_id is distinct from old.workspace_id);
  end if;

  if v_touches_owner
     and auth.uid() is not null
     and coalesce(public.user_workspace_role(v_workspace), '') <> 'owner' then
    raise exception 'workspace_members.role owner-tier changes are made by a workspace owner'
      using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger ws_members_owner_tier_guard
  before insert or update or delete on public.workspace_members
  for each row
  execute function public.guard_workspace_member_role();

create or replace function public.guard_workspace_owner_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.owner_id is distinct from old.owner_id
     and auth.uid() is not null
     and coalesce(public.user_workspace_role(old.id), '') <> 'owner' then
    raise exception 'workspaces.owner_id can only be changed by a workspace owner'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger workspaces_owner_id_guard
  before update on public.workspaces
  for each row
  execute function public.guard_workspace_owner_id();

create trigger tags_workspace_guard
  before update on public.tags
  for each row
  when (old.workspace_id is distinct from new.workspace_id)
  execute function public.guard_workspace_id();
