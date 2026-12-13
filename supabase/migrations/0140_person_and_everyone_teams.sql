-- 0140: person teams, their seats, and the `everyone` team (card #340,
-- ADR-0031; stage 1 slice 1 of the redesign).
--
-- A team now has a kind. A `group` team is what a team has been so far.
-- A `person` team is one account in one workspace. The `everyone` team
-- seats every member of its workspace.
--
-- In this slice the two new kinds are derived data: workspace_members
-- stays the source of truth, and triggers keep the teams and seats in
-- step with it. Nothing reads them yet, so row security hides them and
-- they send no live updates. Later slices point content and access at
-- them.

-- ---------------------------------------------------------------------
-- Shape.
-- ---------------------------------------------------------------------

alter table public.teams
  add column kind text not null default 'group'
    check (kind in ('person', 'group', 'everyone')),
  add column account_id uuid references public.profiles (id) on delete set null,
  add column photo text,
  add constraint teams_account_only_on_person
    check (account_id is null or kind = 'person');

create unique index teams_one_person_per_account
  on public.teams (workspace_id, account_id)
  where kind = 'person' and account_id is not null;
create unique index teams_one_everyone
  on public.teams (workspace_id)
  where kind = 'everyone';
create index teams_account_idx on public.teams (account_id)
  where account_id is not null;

-- A team that is already gone answers true: a cascading delete keeps the
-- behaviour it had before kinds existed.
create function public.team_is_group(p_team_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    (select t.kind = 'group' from public.teams t where t.id = p_team_id),
    true)
$$;

-- ---------------------------------------------------------------------
-- Row security: people see and manage group teams only.
-- ---------------------------------------------------------------------

drop policy teams_select_members on public.teams;
create policy teams_select_members on public.teams
  for select using (
    kind = 'group' and public.user_workspace_role(workspace_id) is not null
  );

drop policy teams_insert_admin on public.teams;
create policy teams_insert_admin on public.teams
  for insert with check (
    kind = 'group'
    and public.user_workspace_role(workspace_id) in ('owner', 'admin')
  );

drop policy teams_update_admin on public.teams;
create policy teams_update_admin on public.teams
  for update using (
    kind = 'group'
    and (public.user_workspace_role(workspace_id) in ('owner', 'admin')
         or public.user_team_role(id) = 'admin')
  )
  with check (
    kind = 'group'
    and (public.user_workspace_role(workspace_id) in ('owner', 'admin')
         or public.user_team_role(id) = 'admin')
  );

drop policy teams_delete_admin on public.teams;
create policy teams_delete_admin on public.teams
  for delete using (
    kind = 'group'
    and public.user_workspace_role(workspace_id) in ('owner', 'admin')
  );

drop policy team_members_select_members on public.team_members;
create policy team_members_select_members on public.team_members
  for select using (
    public.team_is_group(team_id)
    and (user_id = auth.uid()
         or public.user_workspace_role(
              (select t.workspace_id from public.teams t where t.id = team_id)) is not null)
  );

-- ---------------------------------------------------------------------
-- Derived rows are not events: no rate limit, revision bump or
-- broadcast. The membership change that caused them already is one.
-- ---------------------------------------------------------------------

drop trigger rate_limit_teams on public.teams;
create trigger rate_limit_teams
  after insert on public.teams
  for each row when (new.kind = 'group')
  execute function public.rate_limit_person('team_create');

drop trigger bump_workspace_revision_teams on public.teams;
create trigger bump_workspace_revision_teams
  after insert or update on public.teams
  for each row when (new.kind = 'group')
  execute function public.bump_workspace_revision();
create trigger bump_workspace_revision_teams_delete
  after delete on public.teams
  for each row when (old.kind = 'group')
  execute function public.bump_workspace_revision();

drop trigger rt_broadcast_teams on public.teams;
create trigger rt_broadcast_teams
  after insert or update on public.teams
  for each row when (new.kind = 'group')
  execute function public.rt_workspace_broadcast_full();
create trigger rt_broadcast_teams_delete
  after delete on public.teams
  for each row when (old.kind = 'group')
  execute function public.rt_workspace_broadcast_full();

drop trigger bump_workspace_revision_team_members on public.team_members;
create trigger bump_workspace_revision_team_members
  after insert or update on public.team_members
  for each row when (public.team_is_group(new.team_id))
  execute function public.bump_workspace_revision();
create trigger bump_workspace_revision_team_members_delete
  after delete on public.team_members
  for each row when (public.team_is_group(old.team_id))
  execute function public.bump_workspace_revision();

drop trigger rt_broadcast_team_members on public.team_members;
create trigger rt_broadcast_team_members
  after insert or update on public.team_members
  for each row when (public.team_is_group(new.team_id))
  execute function public.rt_workspace_broadcast_row();
create trigger rt_broadcast_team_members_delete
  after delete on public.team_members
  for each row when (public.team_is_group(old.team_id))
  execute function public.rt_workspace_broadcast_row();

-- ---------------------------------------------------------------------
-- Seating. Leaving needs nothing new: clear_departed_member_access
-- already deletes every seat the person holds in the workspace, and the
-- person team stays for them to return to.
-- ---------------------------------------------------------------------

create function public.seat_person(p_workspace_id uuid, p_account_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name     text;
  v_photo    text;
  v_person   uuid;
  v_everyone uuid;
begin
  select left(coalesce(nullif(btrim(p.display_name), ''),
                       nullif(split_part(p.email, '@', 1), ''),
                       'Member'), 60),
         p.avatar_url
    into v_name, v_photo
  from public.profiles p where p.id = p_account_id;

  insert into public.teams (workspace_id, kind, account_id, name, photo)
  values (p_workspace_id, 'person', p_account_id, coalesce(v_name, 'Member'), v_photo)
  on conflict (workspace_id, account_id)
    where kind = 'person' and account_id is not null
  do update set name = excluded.name, photo = excluded.photo
  returning id into v_person;

  insert into public.teams (workspace_id, kind, name)
  values (p_workspace_id, 'everyone', 'everyone')
  on conflict (workspace_id) where kind = 'everyone' do nothing;
  select t.id into v_everyone
  from public.teams t
  where t.workspace_id = p_workspace_id and t.kind = 'everyone';

  -- The role is 'member' on purpose: a team admin seat carries rights
  -- (the 'team_admins' board-creation policy), and these must not.
  insert into public.team_members (team_id, user_id, role)
  values (v_person, p_account_id, 'member'), (v_everyone, p_account_id, 'member')
  on conflict (team_id, user_id) do nothing;
end;
$$;
revoke all on function public.seat_person(uuid, uuid)
  from public, anon, authenticated;

create function public.seat_new_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.seat_person(new.workspace_id, new.user_id);
  return null;
end;
$$;
revoke all on function public.seat_new_member() from public, anon, authenticated;

create trigger workspace_members_seat_person
  after insert on public.workspace_members
  for each row execute function public.seat_new_member();

-- Until a person can set a name and photo per workspace, the account's
-- follow through to the workspaces they are still in.
create function public.sync_person_teams()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.teams t
     set name = left(coalesce(nullif(btrim(new.display_name), ''), t.name), 60),
         photo = new.avatar_url
   where t.kind = 'person' and t.account_id = new.id
     and exists (select 1 from public.team_members tm where tm.team_id = t.id);
  return null;
end;
$$;
revoke all on function public.sync_person_teams() from public, anon, authenticated;

create trigger profiles_sync_person_teams
  after update of display_name, avatar_url on public.profiles
  for each row
  when (old.display_name is distinct from new.display_name
        or old.avatar_url is distinct from new.avatar_url)
  execute function public.sync_person_teams();

-- Everyone who is already a member.
select public.seat_person(wm.workspace_id, wm.user_id)
from public.workspace_members wm
order by wm.created_at;

-- ---------------------------------------------------------------------
-- Guard. Only the database writes person and everyone teams: its own
-- triggers and cascades run nested (depth above 1), a request does not.
-- Added after the backfill, which runs at top level.
-- ---------------------------------------------------------------------

create function public.guard_system_team()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_system boolean := false;
begin
  if pg_trigger_depth() = 1
     and coalesce(current_setting('orbit.purge', true), '') <> 'on' then
    if tg_table_name = 'teams' then
      if tg_op <> 'INSERT' then v_system := old.kind <> 'group'; end if;
      if tg_op <> 'DELETE' then v_system := v_system or new.kind <> 'group'; end if;
    else -- team_members, board_team_access
      if tg_op <> 'INSERT' then v_system := not public.team_is_group(old.team_id); end if;
      if tg_op <> 'DELETE' then
        v_system := v_system or not public.team_is_group(new.team_id);
      end if;
    end if;
    if v_system then
      perform public.orb_raise('FORBIDDEN', 'this team is managed by Orbit',
                               jsonb_build_object('entity', 'team'));
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_system_team() from public, anon, authenticated;

create trigger teams_system_guard
  before insert or update or delete on public.teams
  for each row execute function public.guard_system_team();
create trigger team_members_system_guard
  before insert or update or delete on public.team_members
  for each row execute function public.guard_system_team();
-- Board grants to person and everyone teams arrive with the single
-- access table.
create trigger board_team_access_system_guard
  before insert or update on public.board_team_access
  for each row execute function public.guard_system_team();
