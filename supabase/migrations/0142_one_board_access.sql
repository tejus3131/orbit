-- 0142: one board access table and one access rule (card #340, ADR-0031;
-- stage 1 slice 3 of the redesign).
--
-- The workspace role moves to the person team, and membership is the seat
-- in it. `workspace_members` becomes a read-only view over the two, so
-- there is no second copy. `board_access` and `board_team_access` become
-- one table that grants a team. A board's creator never moves, and a
-- workspace has no owner pointer: owner is only a role.
--
-- expand-contract: roles and grants are copied to their new place before
-- the old tables and columns are dropped or renamed; breaking steps are
-- fine before the release.

-- ---------------------------------------------------------------------
-- Roles on person teams.
-- ---------------------------------------------------------------------

alter table public.teams
  add column workspace_role text
    check (workspace_role in ('owner', 'admin', 'member')),
  add constraint teams_role_only_on_person
    check (workspace_role is null or kind = 'person');

alter table public.teams disable trigger user;
alter table public.team_members disable trigger user;

update public.teams t
   set workspace_role = wm.role
  from public.workspace_members wm
 where t.kind = 'person'
   and t.workspace_id = wm.workspace_id
   and t.account_id = wm.user_id;

-- The seat carries the date the person joined.
update public.team_members s
   set created_at = wm.created_at
  from public.teams t
  join public.workspace_members wm
    on wm.workspace_id = t.workspace_id and wm.user_id = t.account_id
 where s.team_id = t.id and s.user_id = t.account_id and t.kind = 'person';

-- Board creators who have left still need a person team to be named by.
insert into public.teams (workspace_id, kind, account_id, name, photo)
select distinct b.workspace_id, 'person', p.id,
       left(coalesce(nullif(btrim(p.display_name), ''),
                     nullif(split_part(p.email, '@', 1), ''), 'Member'), 60),
       p.avatar_url
  from public.boards b
  join public.profiles p on p.id = b.owner_id
 where b.workspace_id is not null
   and not exists (select 1 from public.teams t
                    where t.workspace_id = b.workspace_id
                      and t.kind = 'person' and t.account_id = p.id);

alter table public.teams enable trigger user;
alter table public.team_members enable trigger user;

-- ---------------------------------------------------------------------
-- Drop what depends on the old shapes. Policies are rebuilt below.
-- ---------------------------------------------------------------------

drop policy boards_select_member on public.boards;
drop policy boards_insert_member on public.boards;
drop policy boards_delete_admin on public.boards;
drop policy workspaces_select_member on public.workspaces;
drop policy workspaces_insert_owner on public.workspaces;
drop policy profiles_select_peers on public.profiles;

drop trigger rt_revocation_boards_handover on public.boards;
drop trigger workspaces_owner_id_guard on public.workspaces;
drop function public.guard_workspace_owner_id();

-- ---------------------------------------------------------------------
-- Boards: the creator is a person team and never moves.
-- ---------------------------------------------------------------------

alter table public.boards disable trigger user;
alter table public.boards drop constraint boards_owner_id_fkey;
alter table public.boards rename column owner_id to created_by;
update public.boards b
   set created_by = public.person_of(b.workspace_id, b.created_by)
 where b.created_by is not null;
alter table public.boards
  add constraint boards_created_by_fkey
    foreign key (created_by) references public.teams (id);
alter table public.boards enable trigger user;

drop trigger boards_stamp_person on public.boards;
create trigger boards_stamp_person
  before insert or update of retired_by, created_by on public.boards
  for each row execute function public.stamp_person('retired_by', 'created_by');

-- ---------------------------------------------------------------------
-- One access table: the team grants table, widened to every kind.
-- ---------------------------------------------------------------------

alter table public.board_team_access disable trigger user;
insert into public.board_team_access (board_id, team_id, access, created_at, workspace_id)
select ba.board_id, public.person_of(b.workspace_id, ba.user_id), ba.access,
       ba.created_at, b.workspace_id
  from public.board_access ba
  join public.boards b on b.id = ba.board_id
 where public.person_of(b.workspace_id, ba.user_id) is not null
   -- A grant without membership was inert; it is not carried over.
   and exists (select 1 from public.workspace_members wm
                where wm.workspace_id = b.workspace_id and wm.user_id = ba.user_id);
alter table public.board_team_access enable trigger user;

drop table public.board_access;
drop trigger board_team_access_system_guard on public.board_team_access;
alter table public.board_team_access rename to board_access;
alter table public.board_access
  rename constraint board_team_access_pkey to board_access_pkey;
alter table public.board_access
  rename constraint board_team_access_board_id_fkey to board_access_board_id_fkey;
alter table public.board_access
  rename constraint board_team_access_team_id_fkey to board_access_team_id_fkey;
alter table public.board_access
  rename constraint board_team_access_access_check to board_access_access_check;
alter index public.board_team_access_team_idx rename to board_access_team_idx;
alter trigger board_revisions_board_team_access on public.board_access
  rename to board_revisions_board_access;
alter trigger board_team_access_workspace on public.board_access
  rename to board_access_workspace;
alter trigger bump_workspace_revision_board_team_access on public.board_access
  rename to bump_workspace_revision_board_access;
alter trigger rt_board_team_access_notice on public.board_access
  rename to rt_board_access_notice;
alter trigger rt_revocation_board_team_access_delete on public.board_access
  rename to rt_revocation_board_access_delete;
alter trigger rt_revocation_board_team_access_reduce on public.board_access
  rename to rt_revocation_board_access_reduce;
drop policy board_team_access_select on public.board_access;
drop policy board_team_access_insert on public.board_access;
drop policy board_team_access_update on public.board_access;
drop policy board_team_access_delete on public.board_access;

-- A grant stays inside the board's workspace.
create function public.guard_board_access_team()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.teams t
    join public.boards b on b.workspace_id = t.workspace_id
    where t.id = new.team_id and b.id = new.board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access',
                             jsonb_build_object('entity', 'team'));
  end if;
  return new;
end;
$$;
revoke all on function public.guard_board_access_team() from public, anon, authenticated;
create trigger board_access_team_guard
  before insert or update on public.board_access
  for each row execute function public.guard_board_access_team();

create function public.team_is_person(p_team_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.teams t
                  where t.id = p_team_id and t.kind = 'person')
$$;

-- ---------------------------------------------------------------------
-- Membership: the view, and the only ways to write it.
-- ---------------------------------------------------------------------

drop table public.workspace_members;
drop function public.guard_workspace_member_role();
drop function public.seat_new_member();
drop function public.seat_person(uuid, uuid);
drop function public.rt_user_broadcast_membership();

create view public.workspace_members
with (security_invoker = true) as
select t.workspace_id, s.user_id, t.workspace_role as role, s.created_at
  from public.teams t
  join public.team_members s on s.team_id = t.id and s.user_id = t.account_id
 where t.kind = 'person';

revoke all on public.workspace_members from public, anon, authenticated;
grant select on public.workspace_members to authenticated, service_role;

create function public.is_workspace_peer(p_account_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.workspace_members me
    join public.workspace_members them on them.workspace_id = me.workspace_id
    where me.user_id = auth.uid() and them.user_id = p_account_id)
$$;
create policy profiles_select_peers on public.profiles
  for select using (id = auth.uid() or public.is_workspace_peer(id));

-- Members read each other's seats of every kind now: membership is one.
drop policy team_members_select_members on public.team_members;
create policy team_members_select_members on public.team_members
  for select using (
    user_id = auth.uid()
    or public.user_workspace_role(
         (select t.workspace_id from public.teams t where t.id = team_id)) is not null
  );

-- Person and everyone teams are written by the database alone. The
-- membership functions below say so with a flag only they set.
create or replace function public.guard_system_team()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_system boolean := false;
begin
  if pg_trigger_depth() = 1
     and coalesce(current_setting('orbit.purge', true), '') <> 'on'
     and coalesce(current_setting('orbit.seating', true), '') <> 'on' then
    if tg_table_name = 'teams' then
      if tg_op <> 'INSERT' then v_system := old.kind <> 'group'; end if;
      if tg_op <> 'DELETE' then v_system := v_system or new.kind <> 'group'; end if;
    else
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

-- Joining. Already a member: nothing changes, the role included. Callers
-- authorize; clients cannot execute it.
create function public.join_workspace(p_workspace_id uuid, p_account_id uuid,
                                      p_role text default 'member')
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
  if exists (select 1 from public.workspace_members wm
              where wm.workspace_id = p_workspace_id and wm.user_id = p_account_id) then
    return;
  end if;
  select left(coalesce(nullif(btrim(p.display_name), ''),
                       nullif(split_part(p.email, '@', 1), ''),
                       'Member'), 60),
         p.avatar_url
    into v_name, v_photo
  from public.profiles p where p.id = p_account_id;

  perform set_config('orbit.seating', 'on', true);
  insert into public.teams (workspace_id, kind, account_id, name, photo, workspace_role)
  values (p_workspace_id, 'person', p_account_id, coalesce(v_name, 'Member'), v_photo, p_role)
  on conflict (workspace_id, account_id)
    where kind = 'person' and account_id is not null
  do update set name = excluded.name, photo = excluded.photo,
                workspace_role = excluded.workspace_role
  returning id into v_person;

  insert into public.teams (workspace_id, kind, name)
  values (p_workspace_id, 'everyone', 'everyone')
  on conflict (workspace_id) where kind = 'everyone' do nothing;
  select t.id into v_everyone
  from public.teams t
  where t.workspace_id = p_workspace_id and t.kind = 'everyone';

  -- Seat role 'member' on purpose: a team admin seat carries rights.
  insert into public.team_members (team_id, user_id, role)
  values (v_person, p_account_id, 'member'), (v_everyone, p_account_id, 'member')
  on conflict (team_id, user_id) do nothing;
  perform set_config('orbit.seating', '', true);
end;
$$;
revoke all on function public.join_workspace(uuid, uuid, text)
  from public, anon, authenticated;

create function public.set_workspace_role(p_workspace_id uuid, p_account_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('orbit.seating', 'on', true);
  update public.teams t set workspace_role = p_role
   where t.kind = 'person' and t.workspace_id = p_workspace_id
     and t.account_id = p_account_id
     and exists (select 1 from public.team_members s where s.team_id = t.id);
  perform set_config('orbit.seating', '', true);
end;
$$;
revoke all on function public.set_workspace_role(uuid, uuid, text)
  from public, anon, authenticated;

-- Leaving is the person seat going; the trigger below clears the rest.
create function public.end_membership(p_workspace_id uuid, p_account_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('orbit.seating', 'on', true);
  delete from public.team_members s using public.teams t
   where s.team_id = t.id and t.kind = 'person'
     and t.workspace_id = p_workspace_id and s.user_id = p_account_id;
  perform set_config('orbit.seating', '', true);
end;
$$;
revoke all on function public.end_membership(uuid, uuid)
  from public, anon, authenticated;

create or replace function public.clear_departed_member_access()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
begin
  select t.workspace_id into v_ws from public.teams t where t.id = old.team_id;
  -- A workspace delete cascades through here with its row already gone.
  if v_ws is null
     or coalesce(current_setting('orbit.workspace_dying', true), '') = 'on'
     or not exists (select 1 from public.workspaces w where w.id = v_ws) then
    return null;
  end if;
  delete from public.board_access ba where ba.team_id = old.team_id;
  delete from public.team_members s using public.teams t
   where t.id = s.team_id and t.workspace_id = v_ws and s.user_id = old.user_id;
  update public.teams set workspace_role = null where id = old.team_id;
  return null;
end;
$$;

-- What a membership change tells the world: the workspace revision, the
-- workspace topic, and the person's own topic.
create function public.membership_changed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws      uuid;
  v_user    uuid;
  v_team    uuid;
  v_op      text;
  v_rev     bigint;
  v_topic   text;
  v_row     jsonb;
begin
  if tg_table_name = 'teams' then
    v_team := new.id;
    v_ws := new.workspace_id;
    v_user := new.account_id;
    v_op := 'update';
    -- A returning or departing person's role without a seat is not news.
    if not exists (select 1 from public.team_members s where s.team_id = v_team) then
      return null;
    end if;
  else
    v_team := coalesce(new.team_id, old.team_id);
    v_user := coalesce(new.user_id, old.user_id);
    v_ws := coalesce(new.workspace_id, old.workspace_id,
                     (select t.workspace_id from public.teams t where t.id = v_team));
    v_op := lower(tg_op);
  end if;
  if v_ws is null or v_user is null then
    return null;
  end if;

  if coalesce(current_setting('orbit.workspace_dying', true), '') <> 'on'
     and exists (select 1 from public.workspaces w where w.id = v_ws) then
    insert into public.workspace_revisions (workspace_id, revision)
    values (v_ws, 1)
    on conflict (workspace_id)
      do update set revision = public.workspace_revisions.revision + 1
    returning revision into v_rev;
    select 'workspace:' || v_ws || ':' || coalesce((
      select tv.version from public.realtime_topic_versions tv
      where tv.scope = 'workspace' and tv.scope_id = v_ws
    ), 1) into v_topic;
    if v_op <> 'delete' then
      select jsonb_build_object('workspace_id', v_ws, 'user_id', v_user,
                                'role', t.workspace_role, 'created_at', s.created_at)
        into v_row
      from public.teams t
      join public.team_members s on s.team_id = t.id and s.user_id = v_user
      where t.id = v_team;
    end if;
    begin
      perform realtime.send(
        jsonb_build_object('entity', 'workspace_member', 'id', v_ws, 'op', v_op, 'rev', v_rev)
          || case when v_row is null then '{}'::jsonb
                  else jsonb_build_object('row', v_row) end,
        v_op, v_topic, true);
    exception when others then
      null; -- the write stands even when the send fails
    end;
  end if;

  if exists (select 1 from public.profiles p where p.id = v_user) then
    begin
      perform realtime.send(
        jsonb_build_object('entity', 'workspace_member', 'id', v_ws, 'op', v_op),
        v_op, 'user:' || v_user, true);
    exception when others then
      null;
    end;
  end if;
  return null;
end;
$$;
revoke all on function public.membership_changed() from public, anon, authenticated;

create trigger membership_changed_join
  after insert on public.team_members
  for each row when (public.team_is_person(new.team_id))
  execute function public.membership_changed();
create trigger membership_changed_leave
  after delete on public.team_members
  for each row when (public.team_is_person(old.team_id))
  execute function public.membership_changed();
create trigger membership_changed_role
  after update of workspace_role on public.teams
  for each row
  when (new.kind = 'person' and old.workspace_role is distinct from new.workspace_role
        and new.workspace_role is not null)
  execute function public.membership_changed();

create trigger team_members_clear_access
  after delete on public.team_members
  for each row when (public.team_is_person(old.team_id))
  execute function public.clear_departed_member_access();

create trigger rt_revocation_member_demote
  after update of workspace_role on public.teams
  for each row
  when (old.workspace_role in ('owner', 'admin') and new.workspace_role = 'member')
  execute function public.rt_access_revoked_bump();

-- ---------------------------------------------------------------------
-- Creating a workspace is one step: the row and its owner.
-- ---------------------------------------------------------------------

create function public.create_workspace(p_name text, p_slug text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'not signed in');
  end if;
  insert into public.workspaces (name, slug) values (p_name, p_slug)
  returning id into v_id;
  perform public.join_workspace(v_id, auth.uid(), 'owner');
  return v_id;
end;
$$;
revoke all on function public.create_workspace(text, text) from public, anon;
grant execute on function public.create_workspace(text, text) to authenticated;

alter table public.workspaces drop column owner_id;

create policy workspaces_select_member on public.workspaces
  for select using (public.user_workspace_role(id) is not null);

-- An account that is the only owner of a workspace takes it along, as the
-- owner pointer's cascade did. The workspace delete guard still refuses
-- when other people or work are in it.
create function public.delete_sole_owner_workspaces()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.workspaces w
   where exists (select 1 from public.workspace_members m
                  where m.workspace_id = w.id and m.user_id = old.id and m.role = 'owner')
     and not exists (select 1 from public.workspace_members m
                      where m.workspace_id = w.id and m.user_id <> old.id and m.role = 'owner');
  return old;
end;
$$;
revoke all on function public.delete_sole_owner_workspaces()
  from public, anon, authenticated;
create trigger profiles_delete_sole_owner_workspaces
  before delete on public.profiles
  for each row execute function public.delete_sole_owner_workspaces();

-- ---------------------------------------------------------------------
-- The one access rule. First match: a grant to your person team, you
-- created the board, you are a workspace owner or admin, the best grant
-- among your other seats. No seat, no access.
-- ---------------------------------------------------------------------

create function public.account_board_access(p_board_id uuid, p_account_id uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select case
    when me.id is null then null
    when mine.access is not null then mine.access
    when b.created_by = me.id then 'edit'
    when me.workspace_role in ('owner', 'admin') then 'edit'
    else (
      select case when bool_or(g.access = 'edit') then 'edit'
                  when count(*) > 0 then 'view' end
      from public.board_access g
      join public.team_members s on s.team_id = g.team_id and s.user_id = p_account_id
      where g.board_id = b.id
    )
  end
  from public.boards b
  left join lateral (
    select t.id, t.workspace_role
    from public.teams t
    join public.team_members s on s.team_id = t.id and s.user_id = p_account_id
    where t.kind = 'person' and t.workspace_id = b.workspace_id
      and t.account_id = p_account_id
  ) me on true
  left join public.board_access mine on mine.board_id = b.id and mine.team_id = me.id
  where b.id = p_board_id
$$;
revoke all on function public.account_board_access(uuid, uuid)
  from public, anon, authenticated;

create or replace function public.user_board_access(p_board_id uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select public.account_board_access(p_board_id, auth.uid())
$$;

-- Answers only a caller who can see the board themselves.
create or replace function public.user_board_access_for(p_board_id uuid, p_user_id uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select public.account_board_access(p_board_id, p_user_id)
  where p_user_id is not null
    and public.user_board_access(p_board_id) is not null
$$;

create or replace function public.user_is_team_admin_on_board(p_board_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.board_access g
    join public.team_members s
      on s.team_id = g.team_id and s.user_id = auth.uid() and s.role = 'admin'
    where g.board_id = p_board_id
  )
$$;

-- The creator arm lets an insert return the new row, which the access
-- function cannot see yet.
create policy boards_select_member on public.boards
  for select using (
    (created_by = public.person_of(workspace_id, auth.uid())
     and public.user_workspace_role(workspace_id) is not null)
    or public.user_board_access(id) is not null
  );
create policy boards_insert_member on public.boards
  for insert with check (
    created_by = public.person_of(workspace_id, auth.uid())
    and workspace_id is not null
    and public.user_can_create_boards(workspace_id)
  );
create policy boards_delete_admin on public.boards
  for delete using (
    (created_by = public.person_of(workspace_id, auth.uid())
     and public.user_workspace_role(workspace_id) is not null)
    or public.user_workspace_role(workspace_id) in ('owner', 'admin')
  );

-- Who may write a grant depends on whom it names, as it did with two
-- tables: a person's through delegation, a team's by its own admins.
create function public.user_can_grant(p_board_id uuid, p_team_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.boards b
    where b.id = p_board_id
      and (
        public.user_workspace_role(b.workspace_id) in ('owner', 'admin')
        or case
             when public.team_is_person(p_team_id) then
               (b.access_delegation and public.user_board_access(b.id) = 'edit')
               or public.user_is_team_admin_on_board(b.id)
             else
               coalesce(public.user_team_role(p_team_id), '') = 'admin'
               and public.user_board_access(b.id) = 'edit'
           end
      )
  )
$$;

create policy board_access_select on public.board_access
  for select using (
    public.user_board_access(board_id) = 'edit'
    or exists (select 1 from public.team_members s
                where s.team_id = board_access.team_id and s.user_id = auth.uid())
  );
create policy board_access_insert on public.board_access
  for insert with check (public.user_can_grant(board_id, team_id));
create policy board_access_update on public.board_access
  for update using (public.user_can_grant(board_id, team_id))
  with check (public.user_can_grant(board_id, team_id));
create policy board_access_delete on public.board_access
  for delete using (public.user_can_grant(board_id, team_id));

-- The two shapes the app and the live notices read, derived from the one
-- table: grants to people by account, grants to teams by team.
create view public.board_person_grants
with (security_invoker = true) as
select g.board_id, t.account_id as user_id, g.workspace_id, g.access
  from public.board_access g
  join public.teams t on t.id = g.team_id
 where t.kind = 'person' and t.account_id is not null;

create view public.board_team_grants
with (security_invoker = true) as
select g.board_id, g.team_id, g.workspace_id, g.access
  from public.board_access g
  join public.teams t on t.id = g.team_id
 where t.kind <> 'person';

revoke all on public.board_person_grants, public.board_team_grants
  from public, anon, authenticated;
grant select on public.board_person_grants, public.board_team_grants
  to authenticated, service_role;

create or replace function public.guard_board_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.created_by is distinct from old.created_by then
    raise exception 'boards.created_by cannot change'
      using errcode = 'insufficient_privilege';
  end if;
  if new.access_delegation is distinct from old.access_delegation
     and auth.uid() is not null
     and coalesce(public.user_workspace_role(old.workspace_id), '') not in ('owner', 'admin') then
    raise exception 'boards.access_delegation can only be changed by a workspace owner or admin'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Functions rewritten for the new shapes.
-- ---------------------------------------------------------------------


CREATE OR REPLACE FUNCTION public.accept_workspace_invite(p_token text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_workspace uuid;
  v_role      text;
  v_email     text;
  v_expires   timestamptz;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'not signed in');
  end if;

  select workspace_id, role, email, expires_at
    into v_workspace, v_role, v_email, v_expires
  from public.workspace_invites
  where token = p_token
    and status = 'pending';

  if v_workspace is null then
    perform public.orb_raise('NOT_FOUND', 'invite not found, revoked, or already used', jsonb_build_object('entity', 'invite'));
  end if;

  -- The binding: the invite names its recipient, and acceptance is
  -- that address's alone. The DETAIL carries only a masked hint of the
  -- invited address — masked here, because the caller of this function
  -- may be anyone holding the link.
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> lower(v_email) then
    perform public.orb_raise('FORBIDDEN', 'this invite was sent to a different email address',
      jsonb_build_object('entity', 'invite', 'email_hint',
        left(v_email, 1) || '***@' || split_part(v_email, '@', 2)));
  end if;

  if v_expires < now() then
    perform public.orb_raise('PRECONDITION', 'this invite has expired',
      jsonb_build_object('entity', 'invite', 'expires_at', v_expires));
  end if;

  -- The allowlist re-check: the invite predates this look, the
  -- workspace may have narrowed since. Same predicate as create-time
  -- (mcp_invite_member) so the two edges cannot drift apart.
  if exists (
    select 1 from public.workspaces w
    where w.id = v_workspace and coalesce(array_length(w.invite_domains, 1), 0) > 0
  ) and not exists (
    select 1 from public.workspaces w
    where w.id = v_workspace
      and lower(split_part(v_email, '@', 2)) = any (w.invite_domains)
  ) then
    perform public.orb_raise('FORBIDDEN', 'email domain is not in this workspace''s invite allowlist', jsonb_build_object('entity', 'workspace'));
  end if;

  perform public.join_workspace(v_workspace, auth.uid(), v_role);

  update public.workspace_invites
     set status = 'accepted'
   where token = p_token;

  return v_workspace;
end;
$function$;

CREATE OR REPLACE FUNCTION public.bump_workspace_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ws uuid;
begin
  -- profiles first, BEFORE touching any record field: the fan-out bump
  -- is its own shape (every workspace the person belongs to), and the
  -- plpgsql trap (0131) says branch before planning `new.<col>`.
  if TG_TABLE_NAME = 'profiles' then
    -- Only a display-field change is a workspace event (see the header):
    -- a theme or username write must not churn every member's revision.
    if TG_OP = 'UPDATE'
       and new.display_name is not distinct from old.display_name
       and new.avatar_url    is not distinct from old.avatar_url then
      return null;
    end if;
    update public.workspace_revisions wr
       set revision = wr.revision + 1
     where wr.workspace_id in (
       select wm.workspace_id
       from public.workspace_members wm
       where wm.user_id = coalesce(new.id, old.id)
     );
    return null;
  end if;

  if TG_TABLE_NAME = 'workspaces' then
    v_ws := coalesce(new.id, old.id);
  elsif TG_TABLE_NAME = 'workspace_invites' then
    v_ws := coalesce(new.workspace_id, old.workspace_id);
  elsif TG_TABLE_NAME = 'teams' then
    v_ws := coalesce(new.workspace_id, old.workspace_id);
  elsif TG_TABLE_NAME = 'team_members' then
    v_ws := coalesce(new.workspace_id, old.workspace_id,
                     (select t.workspace_id from public.teams t
                       where t.id = coalesce(new.team_id, old.team_id)));
  elsif TG_TABLE_NAME = 'tags' then
    v_ws := coalesce(new.workspace_id, old.workspace_id);
  elsif TG_TABLE_NAME = 'boards' then
    v_ws := coalesce(new.workspace_id, old.workspace_id);
  elsif TG_TABLE_NAME = 'board_access' then
    v_ws := coalesce(new.workspace_id, old.workspace_id,
                     (select b.workspace_id from public.boards b
                       where b.id = coalesce(new.board_id, old.board_id)));
  end if;

  -- Null target = a cascade whose parent is already gone: skip, the 0032
  -- pattern. A dying workspace (a workspace DELETE cascading this row
  -- away) is skipped too — nothing to bump, the revision row dies with
  -- the workspace.
  if v_ws is null
     or not exists (select 1 from public.workspaces w where w.id = v_ws) then
    return null;
  end if;

  insert into public.workspace_revisions (workspace_id, revision)
  values (v_ws, 1)
  on conflict (workspace_id)
    do update set revision = public.workspace_revisions.revision + 1;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.changes_since_board(p_board_id uuid, p_since_rev bigint, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_head    bigint;
  v_oldest  bigint;
  v_count   bigint;
  v_changes jsonb;
  v_limit   integer := greatest(coalesce(p_limit, 200), 1);
begin
  -- The head cursor. No revision row = the board is gone (0032's
  -- cascade): nothing can be replayed or folded onto it.
  select revision into v_head
  from public.board_revisions
  where board_id = p_board_id;
  if v_head is null then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', null);
  end if;

  -- Current or ahead: nothing to fold. Empty changes, head echoed —
  -- the client's cursor never moves backwards off this answer.
  if p_since_rev is null or p_since_rev >= v_head then
    return jsonb_build_object('mode', 'changes', 'head_rev', v_head,
                              'changes', '[]'::jsonb);
  end if;

  -- Retention: the gap must start inside the replayable window (the
  -- rev-stamped era; a future events-retention job tightens this the
  -- same way). A partial window would look converged and stay stale.
  select min(rev) into v_oldest
  from public.events
  where board_id = p_board_id and rev is not null;
  if v_oldest is null or p_since_rev < v_oldest - 1 then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', v_head);
  end if;

  -- The bound: zero replayable changes, or more than v_limit of them,
  -- is a snapshot, not a (worse) guess. Zero means every bump in the
  -- gap logged no event (the 0130 coverage gap) — the head may carry
  -- row changes the log never recorded, so only a snapshot is honest.
  -- Over the limit, a truncated replay has the same lie as a partial
  -- window. Both counts are bounded: stop at v_limit + 1.
  select count(*) into v_count
  from (
    select 1 from public.events
    where board_id = p_board_id and rev > p_since_rev
    limit v_limit + 1
  ) bounded;
  if v_count = 0 or v_count > v_limit then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', v_head);
  end if;

  -- The changes: log entries past since_rev, each with the CURRENT row
  -- read back through the caller's RLS (a row deleted or hidden during
  -- the gap reads NULL — the client folds a delete; that IS the
  -- removal signal). op is 0130's kind→op mapping, verbatim.
  select coalesce(jsonb_agg(c.change order by c.change_id), '[]'::jsonb)
  into v_changes
  from (
    select r.change_id, jsonb_build_object(
      'change_id', r.change_id,
      'rev',       r.rev,
      'entity',    r.entity,
      'id',        r.id,
      'op',        r.op,
      'kind',      r.kind,
      'row', case
        when r.op = 'delete' then null
        when r.entity = 'list' then (
          select jsonb_build_object(
            'id',          l.id,
            'board_id',    l.board_id,
            'name',        l.name,
            'position',    l.position,
            'description', l.description,
            'client_op',   l.client_op,
            'created_at',  l.created_at)
          from public.lists l where l.id = r.id)
        when r.entity = 'card' then (
          select jsonb_build_object(
            'id',          c.id,
            'board_id',    c.board_id,
            'list_id',     c.list_id,
            'number',      c.number,
            'title',       c.title,
            'description', c.description,
            'position',    c.position,
            'priority',    c.priority,
            'resolved_at', c.resolved_at,
            'resolved_by', c.resolved_by,
            'created_by',  c.created_by,
            'client_op',   c.client_op,
            'created_at',  c.created_at,
            'updated_at',  c.updated_at)
          from public.cards c where c.id = r.id)
        when r.entity = 'board' then (
          select jsonb_build_object(
            'id',                b.id,
            'name',              b.name,
            'description',       b.description,
            'workspace_id',      b.workspace_id,
            'created_by',        b.created_by,
            'access_delegation', b.access_delegation,
            'client_op',         b.client_op,
            'retired_at',        b.retired_at,
            'retired_by',        b.retired_by,
            'created_at',        b.created_at,
            'updated_at',        b.updated_at)
          from public.boards b where b.id = p_board_id)
        when r.entity = 'comment' then (
          select jsonb_build_object(
            'id',          cc.id,
            'card_id',     cc.card_id,
            'board_id',    cc.board_id,
            'workspace_id', cc.workspace_id,
            'user_id',     cc.user_id,
            'body',        cc.body,
            'seq',         cc.seq,
            'client_op',   cc.client_op,
            'agent',       cc.agent,
            'edited_at',   cc.edited_at,
            'created_at',  cc.created_at)
          from public.card_comments cc where cc.id = r.id)
        when r.entity = 'message' then (
          select jsonb_build_object(
            'id',           bm.id,
            'board_id',     bm.board_id,
            'workspace_id', bm.workspace_id,
            'user_id',      bm.user_id,
            'body',         bm.body,
            'seq',          bm.seq,
            'client_op',    bm.client_op,
            'agent',        bm.agent,
            'edited_at',    bm.edited_at,
            'created_at',   bm.created_at)
          from public.board_messages bm where bm.id = r.id)
        else null
      end
    ) as change
    from (
      select e.id as change_id,
             e.rev,
             e.entity_type as entity,
             e.entity_id   as id,
             e.kind,
             case
               when e.kind in ('created', 'list.created', 'board.created',
                               'comment.created', 'chat.message')
                 then 'insert'
               when e.kind = 'list.deleted' then 'delete'
               else 'update'
             end as op
      from public.events e
      where e.board_id = p_board_id and e.rev > p_since_rev
      order by e.id
      limit v_limit
    ) r
  ) c;

  return jsonb_build_object('mode', 'changes', 'head_rev', v_head,
                            'changes', v_changes);
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_board_message(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board  uuid;
  v_author uuid;
  v_role   text;
  v_team   uuid;
begin
  select m.board_id, m.user_id into v_board, v_author
  from public.board_messages m
  where m.id = p_id and m.deleted_at is null
  for update;
  if not found then perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message')); end if;

  if v_author = auth.uid() then
    v_role := 'author';
  elsif public.user_workspace_role((select b.workspace_id from public.boards b where b.id = v_board)) = 'owner' then
    v_role := 'owner';
  elsif public.user_workspace_role((select b.workspace_id from public.boards b where b.id = v_board)) = 'admin' then
    v_role := 'admin';
  elsif exists (
    select 1
    from public.board_access bta
    join public.team_members tm
      on tm.team_id = bta.team_id
     and tm.user_id = auth.uid()
     and tm.role = 'admin'
    where bta.board_id = v_board
      and bta.access = 'edit'
  ) then
    v_role := 'team_admin';
    select bta.team_id into v_team
    from public.board_access bta
    join public.team_members tm
      on tm.team_id = bta.team_id
     and tm.user_id = auth.uid()
     and tm.role = 'admin'
    where bta.board_id = v_board
      and bta.access = 'edit'
    order by bta.team_id
    limit 1;
  else
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;

  update public.board_messages
  set deleted_at = now(),
      deleted_by = auth.uid(),
      deleted_as = v_role,
      deleted_as_team_id = v_team
  where id = p_id;
  return jsonb_build_object('deleted', true, 'deleted_as', v_role);
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_comment(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board  uuid;
  v_author uuid;
  v_role   text;
  v_team   uuid;
begin
  select c.board_id, cm.user_id into v_board, v_author
  from public.card_comments cm
  join public.cards c on c.id = cm.card_id
  where cm.id = p_id and cm.deleted_at is null
  for update of cm;
  if not found then perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment')); end if;

  if v_author = auth.uid() then
    v_role := 'author';
  elsif public.user_workspace_role((select b.workspace_id from public.boards b where b.id = v_board)) = 'owner' then
    v_role := 'owner';
  elsif public.user_workspace_role((select b.workspace_id from public.boards b where b.id = v_board)) = 'admin' then
    v_role := 'admin';
  elsif exists (
    select 1
    from public.board_access bta
    join public.team_members tm
      on tm.team_id = bta.team_id
     and tm.user_id = auth.uid()
     and tm.role = 'admin'
    where bta.board_id = v_board
      and bta.access = 'edit'
  ) then
    v_role := 'team_admin';
    select bta.team_id into v_team
    from public.board_access bta
    join public.team_members tm
      on tm.team_id = bta.team_id
     and tm.user_id = auth.uid()
     and tm.role = 'admin'
    where bta.board_id = v_board
      and bta.access = 'edit'
    order by bta.team_id
    limit 1;
  else
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;

  update public.card_comments
  set deleted_at = now(),
      deleted_by = auth.uid(),
      deleted_as = v_role,
      deleted_as_team_id = v_team
  where id = p_id;
  return jsonb_build_object('deleted', true, 'deleted_as', v_role);
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_delete_team(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_team uuid := (p_arg->>'team_id')::uuid;
  v_members int;
  v_deactivated boolean := false;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not exists (select 1 from public.teams t where t.id = v_team) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_team))
       or not public.mcp_op_ok(p_ws_ops, 'delete_team', (select t.workspace_id from public.teams t where t.id = v_team)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The web gate: workspace owners/admins only (the RLS update policy
  -- would also let a team admin decommission their own team — the app
  -- never offered that).
  if coalesce(public.user_workspace_role((select t.workspace_id from public.teams t where t.id = v_team)), '') not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'workspace owners/admins only', jsonb_build_object('entity', 'workspace'));
  end if;
  select count(*) into v_members from public.team_members where team_id = v_team;
  if v_members > 0 then
    perform public.orb_raise('PRECONDITION', 'this team still has members — remove them first (or deactivate the team once it is empty)',
                             jsonb_build_object('entity', 'team', 'members', v_members));
  end if;
  update public.teams set deactivated_at = now()
  where id = v_team and deactivated_at is null;
  -- Capture FOUND at the update: the grant strip below would clobber
  -- it (PL/pgSQL resets FOUND on every statement).
  v_deactivated := found;
  -- An already-decommissioned team is a no-op, like the app's writer.
  if v_deactivated then
    -- Fresh slate: no board grants survive a decommission.
    delete from public.board_access where team_id = v_team;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'team_id', v_team, 'deactivated', v_deactivated));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_create_board(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_ws uuid;
  v_name text;
  v_new_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if coalesce(nullif(p_arg->>'workspace_id', ''), '') = '' then
    select wm.workspace_id into v_ws
    from public.workspace_members wm
    where wm.user_id = p_user_id
      and public.mcp_scope_ok(p_scope, wm.workspace_id)
    order by wm.created_at
    limit 1;
  else
    v_ws := (p_arg->>'workspace_id')::uuid;
  end if;
  if v_ws is null then
    perform public.orb_raise('PRECONDITION', 'no workspace for this account', jsonb_build_object('entity', 'workspace'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'create_board', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The workspace's board-creation policy, same rule as the web UI.
  if not (
    public.user_workspace_role(v_ws) in ('owner', 'admin')
    or (select w.board_creation from public.workspaces w where w.id = v_ws) = 'everyone'
    or ((select w.board_creation from public.workspaces w where w.id = v_ws) = 'team_admins'
        and exists (
          select 1 from public.team_members tm
          join public.teams t on t.id = tm.team_id
          where t.workspace_id = v_ws
            and tm.user_id = p_user_id
            and tm.role = 'admin'))
  ) then
    perform public.orb_raise('FORBIDDEN', 'this workspace does not allow you to create boards', jsonb_build_object('entity', 'workspace'));
  end if;
  -- The web writer's cleanText contract: a present name is trimmed and
  -- must not be empty; an ABSENT name keeps the agent default.
  v_name := case when p_arg ? 'name' then left(btrim(coalesce(p_arg->>'name', '')), 80)
                 else 'Untitled' end;
  if p_arg ? 'name' and nullif(v_name, '') is null then
    perform public.orb_raise('VALIDATION', 'Board name cannot be empty');
  end if;

  -- Idempotent create (#257): this client_op already minted a board for
  -- this user — the create is a RETRY. Answer with the existing board
  -- (its default lists rode the original call); no second board, no
  -- second 'created' event.
  if p_arg ? 'client_op' and nullif(p_arg->>'client_op', '') is not null then
    select b.id into v_new_id
    from public.boards b
    where b.client_op = (p_arg->>'client_op')::uuid
      and b.created_by = public.person_of(v_ws, p_user_id)
    limit 1;
    if v_new_id is not null then
      return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));
    end if;
  end if;

  insert into public.boards (name, workspace_id, created_by, description, client_op)
  values (v_name, v_ws, p_user_id,
          left(coalesce(p_arg->>'description', ''), 4000),
          -- The web's provisional-create identity stamp (0012). Agents
          -- never send one (the tool schema is additionalProperties:
          -- false).
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  -- The race the fast path cannot see: two sends of the same client_op
  -- in flight at once. The partial unique index collapses them into
  -- one row; the loser reads the winner's id back out below.
  on conflict (client_op) where client_op is not null do nothing
  returning id into v_new_id;
  if v_new_id is null then
    select b.id into v_new_id
    from public.boards b
    where b.client_op = (p_arg->>'client_op')::uuid
      and b.created_by = public.person_of(v_ws, p_user_id)
    limit 1;
    if v_new_id is null then
      perform public.orb_raise('CONFLICT', 'that client_op is already in use');
    end if;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));
  end if;
  -- The default lists are the board's scaffolding, not three list
  -- creations by the person: exempt them from the creation limits
  -- (0118) for this insert only — the flag is transaction-local, so
  -- anything the person themselves inserts this transaction counts
  -- normally.
  perform set_config('orbit.rate_exempt', 'on', true);
  insert into public.lists (board_id, name, position)
  values (v_new_id, 'To do', 1), (v_new_id, 'In progress', 2), (v_new_id, 'Done', 3);
  perform set_config('orbit.rate_exempt', '', true);
  perform public.log_event(p_user_id, 'board.created', 'board', v_new_id, v_new_id, null,
                           jsonb_build_object('name', v_name));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_create_workspace(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb, p_token_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_new_id uuid;
  v_token_has_ops boolean;
  v_token_scope uuid[];
  v_full boolean := false;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'create_workspace', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  -- The scope compartmentalization only vetoes LEGACY tokens — for
  -- them, scope is the only grant boundary. A per-workspace token
  -- that carries the account 'create workspaces' grant creates
  -- regardless of which workspaces it is scoped to: the account
  -- bucket is the user's explicit, separate choice.
  if p_ws_ops is null and cardinality(p_scope) > 0 then
    perform public.orb_raise('OUT_OF_SCOPE', 'a workspace-scoped connection cannot create workspaces', jsonb_build_object('entity', 'workspace'));
  end if;
  v_new_id := public.create_workspace(
    left(coalesce(p_arg->>'name', 'Untitled'), 80),
    -- Random suffix: two workspaces in the same second by the same user
    -- no longer collide on the slug.
    'ws-' || left(p_user_id::text, 8) || '-' || floor(extract(epoch from now()))::int::text
      || '-' || substr(md5(random()::text), 1, 4));

  -- ── ADR-21: the new workspace joins the creating connection ─────────
  -- Only when the caller speaks for a connection (p_token_id). The
  -- token row — not the passed arguments — decides the shape, so a
  -- crafted call cannot convert a legacy token or claim a grant that
  -- did not land. The update runs under the PAT user's RLS context
  -- and is doubly pinned: own token only, per-workspace shape only.
  if p_token_id is not null then
    select t.workspace_ops is not null, t.workspace_scope
      into v_token_has_ops, v_token_scope
      from public.api_tokens t
      where t.id = p_token_id and t.user_id = p_user_id;
    if v_token_has_ops then
      -- ALL workspace permissions (the user is the owner — the grant
      -- is exactly what they could grant themselves). Existing
      -- buckets merge, never replace: || keeps every other scope
      -- byte-for-byte.
      update public.api_tokens
        set workspace_ops = workspace_ops
             || jsonb_build_object(v_new_id::text, to_jsonb(public.orb_workspace_ops_all()))
        where id = p_token_id and user_id = p_user_id and workspace_ops is not null;
      v_full := found;
      if v_full then
        insert into public.api_token_events (token_id, user_id, kind, workspace_id, detail)
        values (p_token_id, p_user_id, 'workspace_scope_added', v_new_id,
                jsonb_build_object('workspace_id', v_new_id,
                                   'workspace_name', left(coalesce(p_arg->>'name', 'Untitled'), 80),
                                   'grant', 'all workspace ops'));
      end if;
    else
      -- Legacy token: its scope never grows here. Unrestricted ones
      -- (no workspace_scope) already see every workspace they create.
      v_full := v_token_scope is null;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('workspace_id', v_new_id)
    || case when p_token_id is not null then jsonb_build_object(
         'connection_id', p_token_id,
         'connection_path', '/connection/' || p_token_id::text,
         'scope_note', case when v_full
           then 'this connection now has full access to the new workspace — the user can restrict it on the connection page'
           else 'this connection gained no additional access to the new workspace'
         end)
       else '{}'::jsonb end);

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_delete_workspace(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  if public.user_workspace_role(v_ws) is distinct from 'owner' then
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
$function$;

CREATE OR REPLACE FUNCTION public.mcp_leave_workspace(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  end if;
  perform public.end_membership(v_ws, p_user_id);
  -- Their overrides and team seats in this workspace go with the
  -- membership (the trigger below).
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('workspace_id', v_ws, 'left', true));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_remove_member(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  perform public.end_membership(v_ws, v_user);
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('workspace_id', v_ws, 'user_id', v_user, 'removed', true));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_update_member_role(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- Demoting an owner may not leave the workspace ownerless.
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
  end if;
  perform public.set_workspace_role(v_ws, v_user, v_role);
  -- Promoted to owner/admin: their personal overrides in this
  -- workspace go, so the role speaks for itself.
  if v_role in ('owner', 'admin') then
    delete from public.board_access
    where team_id = public.person_of(v_ws, v_user);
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
$function$;

CREATE OR REPLACE FUNCTION public.mcp_search(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_query text;
  v_type text;
  v_author uuid;
  v_team uuid;
  v_tag uuid;
  v_board_id uuid;
  v_from timestamptz;
  v_to timestamptz;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
  v_page jsonb;
  -- card-number lookup (card #237)
  v_n int;         -- the number the query names; null = a text query
  v_cur_rank int;  -- the cursor's rank block: 0 = exact number matches
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  -- Parse and normalize the filters.
  v_query := nullif(btrim(coalesce(p_arg->>'query', '')), '');
  -- A bare integer or #N is a card-number lookup (card #237): the number
  -- matches the cards carrying it — ranked first below — while the
  -- canonical digits remain the text pattern, so titles, bodies and
  -- board names containing them still match, and #004 and 4 search alike.
  -- Past the int4 column no card can carry the value, so it stays text.
  v_n := null;
  if v_query ~ '^#?[0-9]+$' then
    begin
      v_n := regexp_replace(v_query, '^#', '')::int;
    exception when numeric_value_out_of_range then
      v_n := null;
    end;
  end if;
  if v_n is not null then
    v_query := v_n::text;
  end if;
  v_query := case when v_query is null then null
                  else replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') end;
  v_type   := nullif(p_arg->>'type', '');
  if v_type is not null and v_type not in ('card', 'comment', 'message', 'board', 'all') then
    perform public.orb_raise('VALIDATION', 'type must be one of card, comment, message, board, all', jsonb_build_object('entity', 'board'));
  end if;
  v_author := nullif(p_arg->>'author_id', '')::uuid;
  v_team   := nullif(p_arg->>'team_id', '')::uuid;
  v_tag    := nullif(p_arg->>'tag_id', '')::uuid;
  v_board_id := nullif(p_arg->>'board_id', '')::uuid;
  begin
    v_from := nullif(p_arg->>'from', '')::timestamptz;
    v_to   := nullif(p_arg->>'to', '')::timestamptz;
  exception when others then
    perform public.orb_raise('VALIDATION', 'invalid from/to — use ISO 8601 dates');
  end;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  -- Number-query cursors carry the rank as a third segment: page 2 must
  -- neither drop text matches whose created_at sorts before the number
  -- block nor resurface number rows page 1 already returned, and a
  -- cursor without the block cannot say which side of the boundary it
  -- sits on — so it is rejected, not guessed. Text queries rank every
  -- row alike and keep the classic two-segment cursor (rank a constant
  -- 0).
  if v_cur is not null then
    begin
      v_cur_rank := nullif(split_part(v_cur, '|', 3), '')::int;
    exception when others then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end;
    if v_n is not null and coalesce(v_cur_rank, -1) not in (0, 1) then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end if;
  end if;
  if v_n is null then
    v_cur_rank := 0;
  end if;
  select coalesce(jsonb_agg(to_jsonb(p)
             -- exact number matches first (card #237), then the rest newest
             order by (case when v_n is null or p.type = 'card' and p.number = v_n then 0 else 1 end),
                      p.created_at desc, p.id desc), '[]'::jsonb) into v_page
  from (
    select * from (
      -- cards
      select 'card' as type, c.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, null::text as body,
             c.created_by as author_id, c.priority, c.created_at
      from public.cards c
      where (v_type is null or v_type = 'all' or v_type = 'card')
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null
             or (v_n is not null and c.number = v_n)
             or c.title ilike '%' || v_query || '%'
             or c.description ilike '%' || v_query || '%')
        and (v_author is null or c.created_by = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = public.account_of(c.created_by)))
        and (v_tag is null or exists (
               select 1 from public.card_tags ct where ct.card_id = c.id and ct.tag_id = v_tag))
        and (nullif(p_arg->>'priority', '') is null or c.priority = p_arg->>'priority')
        and (v_from is null or c.created_at >= v_from)
        and (v_to is null or c.created_at <= v_to)
      union all
      -- card comments
      select 'comment' as type, cm.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, cm.body as body,
             public.person_of((select b.workspace_id from public.boards b where b.id = c.board_id), cm.user_id) as author_id, null::text as priority, cm.created_at
      from public.card_comments cm
      join public.cards c on c.id = cm.card_id
      where cm.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'comment')
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null or cm.body ilike '%' || v_query || '%')
        and (v_author is null or cm.user_id = public.account_of(v_author))
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = cm.user_id))
        and (v_from is null or cm.created_at >= v_from)
        and (v_to is null or cm.created_at <= v_to)
      union all
      -- board messages
      select 'message' as type, m.id, m.board_id, null::int as number,
             (select b.name from public.boards b where b.id = m.board_id) as board_name,
             null::text as title, m.body as body,
             public.person_of((select b.workspace_id from public.boards b where b.id = m.board_id), m.user_id) as author_id, null::text as priority, m.created_at
      from public.board_messages m
      where m.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = m.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'message')
        and (v_board_id is null or m.board_id = v_board_id)
        and (v_query is null or m.body ilike '%' || v_query || '%')
        and (v_author is null or m.user_id = public.account_of(v_author))
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = m.user_id))
        and (v_from is null or m.created_at >= v_from)
        and (v_to is null or m.created_at <= v_to)
      union all
      -- boards by name
      select 'board' as type, b.id, b.id as board_id, null::int as number,
             b.name as board_name,
             null::text as title, null::text as body,
             b.created_by as author_id, null::text as priority, b.updated_at as created_at
      from public.boards b
      where (v_type is null or v_type = 'all' or v_type = 'board')
        and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', b.workspace_id)
        and (v_board_id is null or b.id = v_board_id)
        and (v_query is null or b.name ilike '%' || v_query || '%')
        and (v_author is null or b.created_by = v_author)
        and (v_from is null or b.updated_at >= v_from)
        and (v_to is null or b.updated_at <= v_to)
    ) u
    where (v_cur_key is null
           -- keyset across the rank boundary: rows in a later block, or
           -- rows in the cursor's block that sort after the cursor row
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) > v_cur_rank
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) = v_cur_rank
              and (u.created_at, u.id) <= (v_cur_key::timestamptz, v_cur_id))
    order by (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end),
             u.created_at desc, u.id desc
    limit v_limit + 1
  ) p;
  -- One extra row was fetched: it only decides whether there is a
  -- next page (and seeds the cursor); it is not returned.
  if jsonb_array_length(v_page) > v_limit then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'items', (select jsonb_agg(t.x order by t.i)
                from jsonb_array_elements(v_page) with ordinality as t(x, i)
                where t.i <= v_limit),
      'next_cursor', (v_page -> v_limit ->> 'created_at') || '|' || (v_page -> v_limit ->> 'id')
        -- number queries append the rank segment (see the cursor parse)
        || case when v_n is null then ''
                else '|' || (case when (v_page -> v_limit ->> 'type') = 'card'
                                       and coalesce((v_page -> v_limit ->> 'number')::int, -1) = v_n
                                  then '0' else '1' end)
                end
    ));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', v_page, 'next_cursor', null));

-- ── boards ──────────────────────────────────────────────────────────
end;
$function$;

CREATE OR REPLACE FUNCTION public.purge_board(p_board_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ws    uuid;
  v_owner uuid;
  v_cards bigint;
begin
  if p_board_id is null or auth.uid() is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  select b.workspace_id, public.account_of(b.created_by) into v_ws, v_owner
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
$function$;

CREATE OR REPLACE FUNCTION public.set_board_retired(p_board_id uuid, p_retired boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ws      uuid;
  v_owner   uuid;
  v_retired timestamptz;
begin
  -- SECURITY DEFINER contract:
  --   * Visibility: reads public.boards as the definer — retired boards
  --     stay SELECT-visible (links and mentions open them), so nothing is
  --     hidden here; the point is that the rules below, not the caller's
  --     RLS, decide.
  --   * Scope: answers for the JWT subject only; the actor is
  --     auth.uid(), who becomes retired_by.
  --   * Writes: boards.retired_at / boards.retired_by on ONE row —
  --     nothing else.
  if p_board_id is null or auth.uid() is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  select b.workspace_id, public.account_of(b.created_by), b.retired_at into v_ws, v_owner, v_retired
  from public.boards b where b.id = p_board_id;
  if v_ws is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- The retire/revive right is the delete right: the member creator or
  -- the workspace owner/admin (0112's boards_delete_admin ladder).
  if not (
       (v_owner = auth.uid()
        and exists (select 1 from public.workspace_members wm
                    where wm.workspace_id = v_ws and wm.user_id = auth.uid()))
       or coalesce(public.user_workspace_role(v_ws), '') in ('owner', 'admin')
     ) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if p_retired then
    -- #268: only OPEN cards refuse — the same predicate as 0115. Resolved
    -- cards stay with their timeline; the board keeps everything.
    if exists (select 1 from public.cards c
               where c.board_id = p_board_id and c.resolved_at is null) then
      perform public.orb_raise('PRECONDITION', 'this board still has open cards — resolve them first', jsonb_build_object('entity', 'board'));
    end if;
    -- False = already retired: the caller's already-answer to give.
    if v_retired is not null then return false; end if;
  else
    -- False = already live.
    if v_retired is null then return false; end if;
  end if;
  -- The boards guard admits exactly this writer: the helper's definer
  -- role inside its own transaction-local GUC window (the 0112
  -- clear_departed_member_access shape) — and the window CLOSES with the
  -- write, so nothing later in the same transaction rides it.
  perform set_config('orbit.board_retire', 'on', true);
  if p_retired then
    update public.boards
    set retired_at = now(), retired_by = auth.uid()
    where id = p_board_id;
  else
    update public.boards
    set retired_at = null, retired_by = null
    where id = p_board_id;
  end if;
  perform set_config('orbit.board_retire', '', true);
  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_check_mention_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
      from (
        select u as x from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as u
        union
        -- A mention names a person's team; grants still name the account.
        select t.account_id::text
        from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as j
        join public.teams t on t.id::text = lower(j)
        where t.kind = 'person' and t.account_id is not null
      ) as ids
      where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and public.user_board_access_for(v_board_id, x::uuid) is null
    ), '[]'::jsonb),
    'blocked_teams', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team_id', x::uuid,
        'name', (select t.name from public.teams t where t.id = x::uuid)
      ) order by x)
      from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
      where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and exists (select 1 from public.teams t where t.id = x::uuid and t.kind <> 'person' and t.deactivated_at is null)
        and not exists (select 1 from public.board_access bta
                        where bta.board_id = v_board_id and bta.team_id = x::uuid)
    ), '[]'::jsonb),
    'can_grant',
      public.user_is_workspace_admin_of_board(v_board_id)
      or coalesce((select b.access_delegation from public.boards b where b.id = v_board_id), false),
    'can_request', true
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_set_board_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board uuid := (p_arg->>'board_id')::uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
  v_access text := p_arg->>'access';
  v_ws uuid;
  v_person uuid;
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
                     (b.created_by = public.person_of(b.workspace_id, auth.uid())
                      and public.user_workspace_role(b.workspace_id) is not null)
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

  v_person := public.person_of(v_ws, v_user);

  if v_access is null then
    -- Clear.
    delete from public.board_access where board_id = v_board and team_id = v_person;
    -- Locked out? Only when no other way in survives the delete.
    v_blocked := public.account_board_access(v_board, v_user) is null
      and exists (select 1 from public.workspace_members wm
                  where wm.workspace_id = v_ws and wm.user_id = v_user);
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
  if not exists (select 1 from public.workspace_members wm
                 where wm.workspace_id = v_ws and wm.user_id = v_user) then
    perform public.orb_raise('NOT_FOUND', 'that person is not a member', jsonb_build_object('entity', 'member'));
  end if;
  select (not exists (select 1 from public.board_access ba
                      where ba.board_id = v_board and ba.team_id = v_person)
          and v_person is distinct from (select b.created_by from public.boards b where b.id = v_board)
          and not exists (select 1 from public.workspace_members wm
                          where wm.workspace_id = v_ws and wm.user_id = v_user
                            and wm.role in ('owner', 'admin')))
    into v_first_grant;
  insert into public.board_access (board_id, team_id, access)
  values (v_board, v_person, v_access)
  on conflict (board_id, team_id) do update set access = excluded.access;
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
$function$;

CREATE OR REPLACE FUNCTION public.mcp_set_board_team_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                     (b.created_by = public.person_of(b.workspace_id, auth.uid())
                      and public.user_workspace_role(b.workspace_id) is not null)
                     or public.user_board_access(b.id) is not null
                   )) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- The team must live in the board's workspace (the app's upsert
  -- relied on the FK; the op says it instead).
  if not exists (
    select 1 from public.teams t
    where t.id = v_team
      and t.kind <> 'person'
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
  if v_access is null then
    delete from public.board_access
    where board_id = v_board and team_id = v_team;
    -- Whoever has no way in once the row is gone is told. The notes
    -- reach them after their access ended, so they ride this function.
    select coalesce(array_agg(tm.user_id order by tm.user_id), '{}'::uuid[]) into v_gaining
    from public.team_members tm
    where tm.team_id = v_team
      and public.account_board_access(v_board, tm.user_id) is null;
    insert into public.notifications (user_id, kind, board_id, actor_id)
    select u, 'access_revoked', v_board, p_user_id from unnest(v_gaining) as u;
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', u, 'kind', 'access_revoked', 'card_id', null,
      'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
      'subject_team_id', null, 'body', null) order by u), '[]'::jsonb) into v_push
    from unnest(v_gaining) as u;
    return jsonb_build_object(
      'ok', true,
      'data', jsonb_build_object('board_id', v_board, 'team_id', v_team, 'access', null),
      'notifications', v_push);
  end if;
  -- Who gains by it, read before the row lands (a re-grant tells nobody).
  select coalesce(array_agg(tm.user_id), '{}'::uuid[]) into v_gaining
  from public.team_members tm
  where tm.team_id = v_team
    and public.account_board_access(v_board, tm.user_id) is null;
  insert into public.board_access (board_id, team_id, access)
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
$function$;

CREATE OR REPLACE FUNCTION public.mcp_grant_board_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_body text;
  v_users uuid[];
  v_teams uuid[];
  v_granted jsonb;
  v_push jsonb := '[]'::jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'grant_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The gate mirrors the board_access INSERT policy exactly (the app
  -- relies on it).
  if not (
    public.user_is_workspace_admin_of_board(v_board_id)
    or (coalesce((select b.access_delegation from public.boards b where b.id = v_board_id), false)
        and public.user_board_access(v_board_id) = 'edit')
    or public.user_is_team_admin_on_board(v_board_id)
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board (needs the board''s access delegation setting with edit access, or a workspace owner/admin)', jsonb_build_object('entity', 'workspace'));
  end if;
  -- The app's body contract: null when it passes none (the withheld
  -- mention re-delivery carries the comment text only when there is one).
  v_body := case when p_arg ? 'body' then left(p_arg->>'body', 200) end;
  -- Valid subjects only: strict uuids that exist. A bogus id must
  -- never kill the op with a raw FK error.
  create temp table if not exists mcp_grant_users (user_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  create temp table if not exists mcp_grant_teams (team_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  delete from mcp_grant_users where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_grant_users
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.profiles pr where pr.id = x::uuid);
  delete from mcp_grant_teams where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_grant_teams
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.teams t where t.id = x::uuid);
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams)
     < jsonb_array_length(coalesce(p_arg->'user_ids', '[]'::jsonb))
       + jsonb_array_length(coalesce(p_arg->'team_ids', '[]'::jsonb)) then
    perform public.orb_raise('NOT_FOUND', 'unknown user or team in the request', jsonb_build_object('entity', 'team'));
  end if;
  -- The grants themselves (RLS-checked).
  insert into public.board_access (board_id, team_id, access)
  select v_board_id, public.person_of(b.workspace_id, u.user_id), 'edit'
  from mcp_grant_users u
  join public.boards b on b.id = v_board_id
  join public.workspace_members wm
    on wm.workspace_id = b.workspace_id and wm.user_id = u.user_id
  on conflict (board_id, team_id) do nothing;
  insert into public.board_access (board_id, team_id, access)
  select v_board_id, t.team_id, 'edit' from mcp_grant_teams t
  on conflict (board_id, team_id) do nothing;
  -- Notify ONLY what actually landed (an RLS-dropped insert must not
  -- produce fake 'granted' notifications): the writer derives its
  -- recipients from the access rows that exist now.
  select coalesce(array_agg(user_id), '{}'::uuid[]) into v_users from mcp_grant_users;
  select coalesce(array_agg(team_id), '{}'::uuid[]) into v_teams from mcp_grant_teams;
  v_granted := public.notify_access_grants(v_board_id, v_users, v_teams,
                                           nullif(p_arg->>'card_id', '')::uuid, v_body);
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams) > 0
     and coalesce((v_granted->>'granted_users')::int, 0)
       + coalesce((v_granted->>'granted_teams')::int, 0) = 0 then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board', jsonb_build_object('entity', 'board'));
  end if;
  v_push := coalesce(v_granted->'rows', '[]'::jsonb);
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('board_id', v_board_id,
                              'granted_users', coalesce((v_granted->>'granted_users')::int, 0),
                              'granted_teams', coalesce((v_granted->>'granted_teams')::int, 0)),
    -- The rows the grant's writer just inserted (web push fan-out; the
    -- edge function only serialises "data", so agents never see this).
    'notifications', v_push);

end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_access_grants(p_board_id uuid, p_user_ids uuid[], p_team_ids uuid[], p_card_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_users uuid[];
  v_teams uuid[];
  v_rows  jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if p_board_id is null or public.user_board_access(p_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- The delegation right board_access' policies carry: a workspace
  -- owner/admin, an editor on a delegation-enabled board, or a team
  -- admin on the board.
  if not (
    public.user_is_workspace_admin_of_board(p_board_id)
    or (coalesce((select b.access_delegation from public.boards b where b.id = p_board_id), false)
        and public.user_board_access(p_board_id) = 'edit')
    or public.user_is_team_admin_on_board(p_board_id)
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board', jsonb_build_object('entity', 'board'));
  end if;
  -- The click target belongs to the board the grant is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- Who actually holds a grant row on the board now (the op just
  -- wrote them; a subject whose insert was refused is not here).
  select coalesce(array_agg(u order by u), '{}'::uuid[]) into v_users
  from unnest(coalesce(p_user_ids, '{}'::uuid[])) as u
  where exists (select 1 from public.board_person_grants ba
                where ba.board_id = p_board_id and ba.user_id = u)
    and public.user_board_access_for(p_board_id, u) is not null;
  select coalesce(array_agg(t order by t), '{}'::uuid[]) into v_teams
  from unnest(coalesce(p_team_ids, '{}'::uuid[])) as t
  where exists (select 1 from public.board_team_grants bta
                where bta.board_id = p_board_id and bta.team_id = t);

  -- The rows the grant justifies: per user the withheld mention + the
  -- access note + the granter's confirmation; per team the same for
  -- each member, the note carrying the team.
  select coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', u, 'kind', 'mention', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', null, 'body', left(p_body, 200))
           order by u)
    from unnest(v_users) as u
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', u, 'kind', 'access_granted', 'card_id', null,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', null, 'body', null)
           order by u)
    from unnest(v_users) as u
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', auth.uid(), 'kind', 'access_provided', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', u, 'subject_team_id', null, 'body', null)
           order by u)
    from unnest(v_users) as u
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', tm.user_id, 'kind', 'mention', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', t, 'body', left(p_body, 200))
           order by t, tm.user_id)
    from unnest(v_teams) as t
    join public.team_members tm on tm.team_id = t
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', tm.user_id, 'kind', 'access_granted', 'card_id', null,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', t, 'body', null)
           order by t, tm.user_id)
    from unnest(v_teams) as t
    join public.team_members tm on tm.team_id = t
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', auth.uid(), 'kind', 'access_provided', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', t, 'body', null)
           order by t)
    from unnest(v_teams) as t
  ), '[]'::jsonb)
  into v_rows;

  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body)
  select (r->>'user_id')::uuid, r->>'kind',
         case when r->>'kind' = 'mention' then p_card_id
              when r->>'kind' = 'access_provided' then p_card_id
              else null end,
         p_board_id, auth.uid(),
         (r->>'subject_id')::uuid, (r->>'subject_team_id')::uuid,
         -- the excerpt rides only the withheld mention it re-delivers
         case when r->>'kind' = 'mention' then left(p_body, 200) end
  from jsonb_array_elements(v_rows) as r;
  return jsonb_build_object(
    'rows', v_rows,
    'granted_users', coalesce(array_length(v_users, 1), 0),
    'granted_teams', coalesce(array_length(v_teams, 1), 0));
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_resolve_access_request(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                     (b.created_by = public.person_of(b.workspace_id, auth.uid())
                      and public.user_workspace_role(b.workspace_id) is not null)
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
      insert into public.board_access (board_id, team_id, access)
      select v_board_id, public.person_of(b.workspace_id, v_subject), 'edit'
      from public.boards b
      join public.workspace_members wm
        on wm.workspace_id = b.workspace_id and wm.user_id = v_subject
      where b.id = v_board_id
      on conflict (board_id, team_id) do nothing;
      insert into public.notifications (user_id, kind, board_id, actor_id, subject_id)
      values (v_subject, 'access_granted', v_board_id, p_user_id, null);
      -- The withheld mention, delivered at last: per (asker, card) the
      -- request was made on, credited to whoever mentioned them.
      insert into public.notifications (user_id, kind, card_id, board_id, actor_id)
      select v_subject, 'mention', (p->>'card_id')::uuid, v_board_id, (p->>'actor_id')::uuid
      from jsonb_array_elements(v_pairs) as p;
    else
      insert into public.board_access (board_id, team_id, access)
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
$function$;

CREATE OR REPLACE FUNCTION public.notify_chat_mentions(p_actor_id uuid, p_board_id uuid, p_card_id uuid, p_body text, p_followers uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_all     boolean;
  v_targets uuid[];
  v_quiet   uuid[];
  v_ws      uuid;
  v_rows    jsonb;
begin
  -- The acting user is the JWT subject (ADR-5).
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
    return jsonb_build_object('loud', '[]'::jsonb, 'quiet', '[]'::jsonb,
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
      select distinct pm.ref from public.parse_mentions(p_body) pm
      join public.teams t on t.id = pm.ref and t.kind = 'person'
      where pm.kind = 'team'
    ),
    mentioned_teams as (
      select distinct pm.ref from public.parse_mentions(p_body) pm
      join public.teams t on t.id = pm.ref and t.kind <> 'person'
      where pm.kind = 'team'
    ),
    audience as (
      select wm.user_id as uid
      from public.workspace_members wm
      where wm.workspace_id = v_ws
        and wm.user_id is distinct from p_actor_id
        -- the recipient probe answers exactly the board-visibility rules
        and public.user_board_access_for(p_board_id, wm.user_id) is not null
    ),
    resolved as (
      select a.uid,
             exists (select 1 from public.team_members tm
                     join mentioned m on m.ref = tm.team_id
                     where tm.user_id = a.uid) as is_direct,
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

  -- The withheld report: mentioned people who cannot see the board,
  -- and mentioned teams with no accessible member at all.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.ref, 'name', coalesce(x.name, 'someone'))
           order by x.ref), '[]'::jsonb)
  into v_rows
  from (
    select distinct t.account_id as ref,
           -- The name only for a workspace the caller belongs to.
           case when exists (
             select 1 from public.workspace_members me
             where me.user_id = p_actor_id and me.workspace_id = t.workspace_id
           ) then t.name end as name
    from public.parse_mentions(p_body) pm
    join public.teams t on t.id = pm.ref and t.kind = 'person'
    where pm.kind = 'team' and t.account_id is not null and t.account_id <> p_actor_id
  ) x
  where public.account_board_access(p_board_id, x.ref) is null;

  return jsonb_build_object(
    'loud', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'subject_id', null, 'subject_team_id', null,
               'body', left(coalesce(p_body, ''), 200))
             order by t)
      from unnest(v_targets) as t), '[]'::jsonb),
    'quiet', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t, 'kind', 'chat', 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'subject_id', null, 'subject_team_id', null,
               'body', left(coalesce(p_body, ''), 200))
             order by t)
      from unnest(v_quiet) as t), '[]'::jsonb),
    'withheld_users', v_rows,
    'withheld_teams', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.ref, 'name', coalesce(te.name, 'a team')) order by x.ref)
      from (select distinct ref from public.parse_mentions(p_body) pm
            where pm.kind = 'team'
              and not exists (select 1 from public.teams pt
                              where pt.id = pm.ref and pt.kind = 'person')) x
      left join public.teams te on te.id = x.ref
        -- Same visibility restatement for the team's name (the teams
        -- policy: a member of its workspace): a team the caller
        -- cannot see reads as 'a team'.
        and exists (
          select 1 from public.workspace_members me
          where me.user_id = p_actor_id
            and me.workspace_id = te.workspace_id
        )
      -- A team is withheld when NO member of it can see the board.
      where not exists (
        select 1 from public.team_members tm
        where tm.team_id = x.ref
          and public.account_board_access(p_board_id, tm.user_id) is not null
      )
    ), '[]'::jsonb));

end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_workspace_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_cards int;
  v_messages int;
  v_members int;
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return old;
  end if;
  -- Everyone but the person deleting it. With no person (an account
  -- delete, an operator) one member is that owner.
  select case when auth.uid() is null then greatest(count(*) - 1, 0)
              else count(*) filter (where user_id <> auth.uid()) end
    into v_members
  from public.workspace_members
  where workspace_id = old.id;
  if v_members > 0 then
    raise exception 'this workspace still has % other member% — remove them (or transfer ownership) before deleting; their boards and content would go with it',
      v_members, case when v_members = 1 then '' else 's' end;
  end if;
  select count(*) into v_cards
  from public.cards c
  join public.boards b on b.id = c.board_id
  where b.workspace_id = old.id;
  if v_cards > 0 then
    raise exception 'boards in this workspace still hold % card% — work cannot be deleted; the workspace keeps its boards (retire the finished ones)',
      v_cards, case when v_cards = 1 then '' else 's' end;
  end if;
  select count(*) into v_messages
  from public.board_messages m
  join public.boards b on b.id = m.board_id
  where b.workspace_id = old.id;
  if v_messages > 0 then
    raise exception 'boards in this workspace still hold % chat message% — work cannot be deleted; the workspace keeps its boards',
      v_messages, case when v_messages = 1 then '' else 's' end;
  end if;
  perform set_config('orbit.purge', 'on', true);
  -- Memberships end while the workspace still exists, so the people in
  -- it hear about it and nothing they held outlives them.
  perform set_config('orbit.workspace_dying', 'on', true);
  delete from public.team_members m using public.teams t
   where t.id = m.team_id and t.workspace_id = old.id and t.kind = 'person';
  perform set_config('orbit.workspace_dying', '', true);
  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rt_access_revoked_bump()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ws    uuid;
  v_board uuid;
begin
  -- A dying workspace has nobody left to rotate topics for.
  if coalesce(current_setting('orbit.workspace_dying', true), '') = 'on' then
    return null;
  end if;

  if TG_TABLE_NAME = 'board_access' then
    v_board := coalesce(new.board_id, old.board_id);
    perform public.rt_bump_topic_version('board', v_board);
    perform public.rt_bump_topic_version('presence', v_board);
    return null;
  end if;

  -- A membership ending or a role dropping rotates the whole workspace;
  -- any other seat going rotates the boards its team was granted.
  if TG_TABLE_NAME = 'teams' then
    v_ws := old.workspace_id;
  elsif public.team_is_person(old.team_id) then
    select t.workspace_id into v_ws from public.teams t where t.id = old.team_id;
  else
    for v_board in
      select g.board_id from public.board_access g where g.team_id = old.team_id
    loop
      perform public.rt_bump_topic_version('board', v_board);
      perform public.rt_bump_topic_version('presence', v_board);
    end loop;
    return null;
  end if;

  perform public.rt_bump_topic_version('workspace', v_ws);
  perform public.rt_bump_topic_version('relay', v_ws);
  for v_board in
    select b.id from public.boards b where b.workspace_id = v_ws
  loop
    perform public.rt_bump_topic_version('board', v_board);
    perform public.rt_bump_topic_version('presence', v_board);
  end loop;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rt_board_access_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_entity   text;
  v_board    uuid;
  v_topic    text;
  v_ws_topic text;
  v_op       text;
begin
  -- The notice names which of the two read shapes changed.
  v_entity := case when public.team_is_person(coalesce(new.team_id, old.team_id))
                   then 'board_access' else 'board_team_access' end;
  v_board  := coalesce(new.board_id, old.board_id);
  v_op     := lower(TG_OP);

  -- A dead board: the board topic is gone and the workspace send would
  -- carry an id nobody can resolve — skip, the 0130 pattern.
  if v_board is null
     or not exists (select 1 from public.boards b where b.id = v_board) then
    return null;
  end if;

  select 'board:' || v_board || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'board' and tv.scope_id = v_board
  ), 1)
  into v_topic;
  select 'workspace:' || b.workspace_id || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'workspace' and tv.scope_id = b.workspace_id
  ), 1)
  into v_ws_topic
  from public.boards b where b.id = v_board;

  begin
    perform realtime.send(
      jsonb_build_object('entity', v_entity, 'id', v_board, 'op', v_op),
      v_op, v_topic, true);
    perform realtime.send(
      jsonb_build_object('entity', v_entity, 'id', v_board, 'op', v_op),
      v_op, v_ws_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rt_workspace_broadcast_full()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ws     uuid;
  v_rev    bigint;
  v_topic  text;
  v_op     text;
  v_entity text;
  v_id     uuid;
  v_row    jsonb;
begin
  -- Branch by table BEFORE touching any record field (the 0131 trap:
  -- `new.id` does not exist on workspace_members).
  if TG_TABLE_NAME = 'workspaces' then
    v_entity := 'workspace';
    v_ws     := coalesce(new.id, old.id);
    v_id     := v_ws;
  elsif TG_TABLE_NAME = 'teams' then
    v_entity := 'team';
    v_ws     := coalesce(new.workspace_id, old.workspace_id);
    v_id     := coalesce(new.id, old.id);
  end if;

  -- A dying workspace: the row itself goes on an insert/update path only
  -- (workspaces has no delete trigger), but a workspace_members row whose
  -- workspace is already gone (the delete cascade) is skipped.
  if v_ws is null
     or not exists (select 1 from public.workspaces w where w.id = v_ws) then
    return null;
  end if;

  select wr.revision into v_rev
  from public.workspace_revisions wr
  where wr.workspace_id = v_ws;
  if v_rev is null then
    return null;
  end if;

  select 'workspace:' || v_ws || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'workspace' and tv.scope_id = v_ws
  ), 1)
  into v_topic;

  if TG_OP = 'DELETE' then
    v_op := 'delete'; -- a member leaving / a removal: id only, no row
  else
    v_op := lower(TG_OP);
    if TG_TABLE_NAME = 'workspaces' then
      v_row := jsonb_build_object(
        'id',             new.id,
        'name',           new.name,
        'slug',           new.slug,
        'invite_domains', new.invite_domains,
        'board_creation', new.board_creation,
        'created_at',     new.created_at);
    elsif TG_TABLE_NAME = 'teams' then
      v_row := jsonb_build_object(
        'id',           new.id,
        'workspace_id', new.workspace_id,
        'name',         new.name,
        'description',  new.description,
        'created_at',   new.created_at);
    end if;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', v_entity, 'id', v_id, 'op', v_op, 'rev', v_rev)
        || case when v_row is null then '{}'::jsonb
                else jsonb_build_object('row', v_row) end,
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$function$;
