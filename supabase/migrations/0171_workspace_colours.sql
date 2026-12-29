-- 0171: a colour per workspace, and one of your own (ADR-0035).
--
-- workspaces.colour is the default everyone starts with; only the owner changes
-- it. person_prefs is what a person keeps for themselves in one workspace, on
-- their person team, so it comes back when they rejoin. No row means "follow the
-- default". Both hold a hue: a whole number from 0 to 359, never CSS.

alter table public.workspaces add column colour smallint not null default 95
  constraint workspaces_colour_is_a_hue check (colour between 0 and 359);

create table public.person_prefs (
  team_id uuid primary key references public.teams (id) on delete cascade,
  colour  smallint constraint person_prefs_colour_is_a_hue check (colour between 0 and 359)
);
alter table public.person_prefs enable row level security;
-- Nobody else sees it, and it changes only through the function below.
create policy person_prefs_select_own on public.person_prefs
  for select using (exists (
    select 1 from public.teams t
     where t.id = person_prefs.team_id and t.kind = 'person' and t.account_id = (select auth.uid())));
revoke all on public.person_prefs from public, anon, authenticated;
grant select on public.person_prefs to authenticated;
grant all on public.person_prefs to service_role;

-- Admins may edit other fields of the row, so the owner rule sits on the column.
create function public.guard_workspace_colour()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and public.user_workspace_role(old.id) is distinct from 'owner' then
    perform public.orb_raise('FORBIDDEN', 'workspace owners only', jsonb_build_object('entity', 'workspace'));
  end if;
  return new;
end;
$$;
revoke all on function public.guard_workspace_colour() from public, anon, authenticated;
create trigger guard_workspace_colour
  before update of colour on public.workspaces
  for each row when (new.colour is distinct from old.colour)
  execute function public.guard_workspace_colour();

create function public.set_workspace_colour(p_workspace_id uuid, p_colour integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_colour is null or p_colour not between 0 and 359 then
    perform public.orb_raise('VALIDATION', 'a colour is a number from 0 to 359', jsonb_build_object('entity', 'workspace'));
  end if;
  update public.workspaces set colour = p_colour where id = p_workspace_id;
end;
$$;

-- Null goes back to the workspace's default.
create function public.set_my_workspace_colour(p_workspace_id uuid, p_colour integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.user_workspace_role(p_workspace_id) is null then
    perform public.orb_raise('FORBIDDEN', 'members only', jsonb_build_object('entity', 'workspace'));
  end if;
  if p_colour not between 0 and 359 then
    perform public.orb_raise('VALIDATION', 'a colour is a number from 0 to 359', jsonb_build_object('entity', 'workspace'));
  end if;
  insert into public.person_prefs (team_id, colour)
  values (public.person_of(p_workspace_id, auth.uid()), p_colour)
  on conflict (team_id) do update set colour = excluded.colour;
end;
$$;

revoke all on function public.set_workspace_colour(uuid, integer) from public, anon;
revoke all on function public.set_my_workspace_colour(uuid, integer) from public, anon;
grant execute on function public.set_workspace_colour(uuid, integer) to authenticated;
grant execute on function public.set_my_workspace_colour(uuid, integer) to authenticated;

-- My other pages and devices hear that something of mine changed (0139's
-- notice: no value in it). The default travels with the workspace row's own event.
create function public.rt_user_broadcast_prefs()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account uuid;
begin
  select account_id into v_account from public.teams where id = new.team_id;
  if v_account is null then return null; end if;
  begin
    perform realtime.send(
      jsonb_build_object('entity', 'user_profile', 'id', v_account, 'op', 'update'),
      'update', 'user:' || v_account, true);
  exception when others then
    null; -- the write stands even when the send fails
  end;
  return null;
end;
$$;
revoke all on function public.rt_user_broadcast_prefs() from public, anon, authenticated;
create trigger rt_user_broadcast_prefs
  after insert or update on public.person_prefs
  for each row execute function public.rt_user_broadcast_prefs();
