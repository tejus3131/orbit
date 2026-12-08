-- 0145: leaving, account deletion with the 30-day grace, status on the
-- person team, and the renames (card #340, ADR-0033; stage 1 slice 6).
--
-- Leaving takes the open work with it: open card assignments and the
-- departed seat's rows on `channel` channels go; resolved assignments
-- and DM rows stay as history. Deleting an account stops being a
-- cascade: the account asks for deletion, a 30-day grace follows,
-- signing in cancels it, and the nightly purge hands ownership over
-- before the account goes. Status moves onto the person team (peers in
-- a workspace read it there); presets and work hours stay with the
-- account in `status_settings`. `profiles` becomes `accounts`, and the
-- dead schema of the first year (attachments, board counters, the
-- unused username) goes.
--
-- expand-contract: status is copied to the person teams and `workspace_
-- members`/history keep resolving names before `profiles` is renamed
-- and `user_status` dropped; breaking steps are fine before the release.

-- ---------------------------------------------------------------------
-- profiles becomes accounts; the unused username goes. Everything below
-- names the new table.
-- ---------------------------------------------------------------------

-- A unique index, not a constraint (lower(username) partial).
drop index public.profiles_username_key;
-- The profile-broadcast trigger is column-level and lists username;
-- re-cut without it (the body's recreation below already dropped the
-- username condition), then the column goes.
drop trigger rt_user_broadcast_profile on public.profiles;
alter table public.profiles drop column username;
alter table public.profiles rename to accounts;

create trigger rt_user_broadcast_profile
  after update of theme, display_name, avatar_url
  on public.accounts
  for each row
  execute function public.rt_user_broadcast_profile();

-- ---------------------------------------------------------------------
-- Status columns on person teams.
-- ---------------------------------------------------------------------

alter table public.teams
  add column status_emoji    text,
  add column status_label    text,
  add column status_dnd      boolean not null default false,
  add column status_clear_at timestamptz,
  add column status_updated_at timestamptz;

-- The four fields move as one row: a status write that touches any of
-- them stamps the time, so "the current status" is well-defined.
create function public.guard_status_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.status_emoji, new.status_label, new.status_dnd, new.status_clear_at)
     is distinct from
     (old.status_emoji, old.status_label, old.status_dnd, old.status_clear_at)
  then
    new.status_updated_at := now();
  end if;
  return new;
end;
$$;

create trigger teams_status_stamp
  before update of status_emoji, status_label, status_dnd, status_clear_at
  on public.teams
  for each row
  execute function public.guard_status_stamp();

-- Settings stay with the account: presets and work hours follow you,
-- not the workspace. The old `user_status` row splits: the four status
-- fields go to the teams above, the rest lands here.
create table public.status_settings (
  account_id uuid primary key references public.accounts (id) on delete cascade,
  presets    jsonb not null default '[]'::jsonb,
  work_start text,
  work_end   text,
  workdays   int[] not null default '{1,2,3,4,5}',
  updated_at timestamptz not null default now()
);

alter table public.status_settings enable row level security;

-- Everyone signed-in reads (hover cards and profile pages show
-- statuses; nothing here is sensitive), only the owner writes — the
-- same shape `user_status` had.
create policy status_settings_select_auth on public.status_settings
  for select using (auth.uid() is not null);
create policy status_settings_write_own on public.status_settings
  for insert with check (account_id = auth.uid());
create policy status_settings_update_own on public.status_settings
  for update using (account_id = auth.uid())
  with check (account_id = auth.uid());

-- The move: every person team takes the account's status; settings
-- keep their row. Person-team rows are system-managed (0140), so the
-- user triggers stand down for the copy and stand back up after.
alter table public.teams disable trigger user;

update public.teams t
   set status_emoji    = s.emoji,
       status_label    = s.label,
       status_dnd      = s.dnd,
       status_clear_at = s.clear_at,
       status_updated_at = s.updated_at
  from public.user_status s
 where t.kind = 'person' and t.account_id = s.user_id
   and exists (select 1 from public.team_members m where m.team_id = t.id);

alter table public.teams enable trigger user;

insert into public.status_settings (account_id, presets, work_start, work_end, workdays, updated_at)
select user_id, presets, work_start, work_end, workdays, updated_at
  from public.user_status;

drop table public.user_status;

-- The one write path for the current status (ADR-5): the web server
-- function and the MCP op both run this. A status is yours, so every
-- person team shows the same one; the write lands on all of them.
-- Definer, like every system-team writer: teams have no client UPDATE
-- policy (a row policy could not be column-scoped — it would open
-- workspace_role too), so the function checks the JWT and touches only
-- the status columns. The `orbit.seating` flag (0140) is what lets it
-- touch the system-managed person rows.
create function public.set_my_status(p_arg jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_emoji   text := nullif(p_arg->>'emoji', '');
  v_label   text := nullif(left(coalesce(p_arg->>'label', ''), 60), '');
  v_dnd     boolean := coalesce((p_arg->>'dnd')::boolean, false);
  v_clear_at timestamptz :=
    -- Full write (0121's rule): every call settles the self-clearing
    -- window — now + minutes when positive, NULL ("until removed")
    -- otherwise — so a re-set after an expired window revives.
    case when coalesce((p_arg->>'minutes')::int, 0) > 0
         then now() + make_interval(mins => (p_arg->>'minutes')::int) end;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  perform set_config('orbit.seating', 'on', true);
  update public.teams t
     set status_emoji = v_emoji,
         status_label = v_label,
         status_dnd   = v_dnd,
         status_clear_at = v_clear_at
   where t.kind = 'person' and t.account_id = auth.uid()
     and exists (select 1 from public.team_members s where s.team_id = t.id);
  perform set_config('orbit.seating', '', true);
end;
$$;

-- The current status and the settings, shaped like the old `user_status`
-- row so readers keep their contract. The status read is the most
-- recently set one across the account's person teams.
create function public.get_my_status()
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_team record;
  v_set  public.status_settings%rowtype;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select t.status_emoji, t.status_label, t.status_dnd, t.status_clear_at, t.status_updated_at
    into v_team
    from public.teams t
   where t.kind = 'person' and t.account_id = auth.uid()
   order by t.status_updated_at desc nulls last
   limit 1;
  select * into v_set from public.status_settings s where s.account_id = auth.uid();
  return jsonb_build_object(
    'emoji', v_team.status_emoji,
    'label', v_team.status_label,
    'clear_at', v_team.status_clear_at,
    'dnd', coalesce(v_team.status_dnd, false),
    'presets', coalesce(v_set.presets, '[]'::jsonb),
    'work_start', v_set.work_start,
    'work_end', v_set.work_end,
    'workdays', coalesce(v_set.workdays, '{1,2,3,4,5}'),
    'updated_at', greatest(v_team.status_updated_at, v_set.updated_at));
end;
$$;

revoke all on function public.set_my_status(jsonb), public.get_my_status()
  from public, anon;
grant execute on function public.set_my_status(jsonb), public.get_my_status()
  to authenticated;

-- A new seat takes the status you already wear (ADR-0031: the person
-- team carries your status). The copy reads the account's latest one.
create or replace function public.join_workspace(p_workspace_id uuid, p_account_id uuid, p_role text default 'member')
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
  v_status   record;
begin
  if exists (select 1 from public.workspace_members wm
              where wm.workspace_id = p_workspace_id and wm.user_id = p_account_id) then
    return;
  end if;
  select left(coalesce(nullif(btrim(a.display_name), ''),
                       nullif(split_part(a.email, '@', 1), ''),
                       'Member'), 60),
         a.avatar_url
    into v_name, v_photo
    from public.accounts a where a.id = p_account_id;

  -- The status you already wear: the latest one set on any person team.
  select t.status_emoji, t.status_label, t.status_dnd, t.status_clear_at,
         t.status_updated_at
    into v_status
    from public.teams t
   where t.kind = 'person' and t.account_id = p_account_id
   order by t.status_updated_at desc nulls last
   limit 1;

  perform set_config('orbit.seating', 'on', true);
  insert into public.teams (workspace_id, kind, account_id, name, photo, workspace_role,
                            status_emoji, status_label, status_dnd, status_clear_at,
                            status_updated_at)
  values (p_workspace_id, 'person', p_account_id, coalesce(v_name, 'Member'), v_photo, p_role,
          v_status.status_emoji, v_status.status_label,
          coalesce(v_status.status_dnd, false), v_status.status_clear_at,
          v_status.status_updated_at)
  on conflict (workspace_id, account_id)
    where kind = 'person' and account_id is not null
  do update set name = excluded.name, photo = excluded.photo,
                workspace_role = excluded.workspace_role,
                status_emoji = excluded.status_emoji,
                status_label = excluded.status_label,
                status_dnd = excluded.status_dnd,
                status_clear_at = excluded.status_clear_at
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

-- ---------------------------------------------------------------------
-- The status ops move to the new storage, same signatures (ADR-5).
-- ---------------------------------------------------------------------

create or replace function public.mcp_set_status(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $$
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
  if not public.mcp_op_ok(p_ws_ops, 'set_status', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  perform public.set_my_status(p_arg);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'emoji', nullif(p_arg->>'emoji', ''),
    'label', nullif(left(coalesce(p_arg->>'label', ''), 60), ''),
    'dnd', coalesce((p_arg->>'dnd')::boolean, false)));

end;
$$;

create or replace function public.mcp_save_status_preset(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_emoji text := p_arg->>'emoji';
  v_label text := left(p_arg->>'label', 60);
  v_dnd boolean := coalesce((p_arg->>'dnd')::boolean, false);
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_op_ok(p_ws_ops, 'save_status_preset', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  insert into public.status_settings (account_id, presets, updated_at)
  values (p_user_id, jsonb_build_array(jsonb_build_object(
            'emoji', v_emoji, 'label', v_label, 'dnd', v_dnd)), now())
  on conflict (account_id) do update set
    presets = jsonb_path_query_array(
      coalesce((
        select jsonb_agg(elem order by ord)
        from jsonb_array_elements(public.status_settings.presets) with ordinality as t(elem, ord)
        where not ((elem->'emoji') is not distinct from to_jsonb(v_emoji)
                  and (elem->'label') is not distinct from to_jsonb(v_label))
      ), '[]'::jsonb)
      || jsonb_build_object('emoji', v_emoji, 'label', v_label, 'dnd', v_dnd),
      '$[0 to 7]'),
    updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('presets',
    (select presets from public.status_settings where account_id = p_user_id)));

end;
$$;

create or replace function public.mcp_delete_status_preset(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_op_ok(p_ws_ops, 'delete_status_preset', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg->>'index' !~ '^[0-9]+$' then
    perform public.orb_raise('VALIDATION', 'invalid preset index');
  end if;
  insert into public.status_settings (account_id, presets, updated_at)
  values (p_user_id, '[]'::jsonb, now())
  on conflict (account_id) do update set
    presets = coalesce((
      select jsonb_agg(elem order by ord)
      from jsonb_array_elements(public.status_settings.presets) with ordinality as t(elem, ord)
      where ord::int <> (p_arg->>'index')::int + 1
    ), '[]'::jsonb),
    updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('presets',
    (select presets from public.status_settings where account_id = p_user_id)));

end;
$$;

create or replace function public.mcp_set_work_hours(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_days int[];
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_op_ok(p_ws_ops, 'set_work_hours', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'workdays' and jsonb_typeof(p_arg->'workdays') = 'array' then
    select coalesce(array_agg(x::int order by ord), '{}'::int[])
      into v_days
      from jsonb_array_elements_text(p_arg->'workdays') with ordinality as t(x, ord)
      where x ~ '^[0-9]+$';
  end if;
  insert into public.status_settings (account_id, work_start, work_end, workdays, updated_at)
  values (p_user_id,
          case when p_arg ? 'start' then nullif(p_arg->>'start', '') end,
          case when p_arg ? 'end' then nullif(p_arg->>'end', '') end,
          coalesce(v_days, '{1,2,3,4,5}'),
          now())
  on conflict (account_id) do update set
    work_start = excluded.work_start,
    work_end = excluded.work_end,
    workdays = excluded.workdays,
    updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'work_start', (select work_start from public.status_settings where account_id = p_user_id),
    'work_end', (select work_end from public.status_settings where account_id = p_user_id),
    'workdays', (select to_jsonb(workdays) from public.status_settings where account_id = p_user_id)));

end;
$$;

revoke execute on function public.mcp_set_status(uuid, jsonb, uuid[], jsonb),
  public.mcp_save_status_preset(uuid, jsonb, uuid[], jsonb),
  public.mcp_delete_status_preset(uuid, jsonb, uuid[], jsonb),
  public.mcp_set_work_hours(uuid, jsonb, uuid[], jsonb)
  from public, anon;
grant execute on function public.mcp_set_status(uuid, jsonb, uuid[], jsonb),
  public.mcp_save_status_preset(uuid, jsonb, uuid[], jsonb),
  public.mcp_delete_status_preset(uuid, jsonb, uuid[], jsonb),
  public.mcp_set_work_hours(uuid, jsonb, uuid[], jsonb)
  to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Leaving takes the open work with it, and the status on that seat.
-- ---------------------------------------------------------------------

-- ADR-0033: content stays under the person's name after they leave,
-- but the open work is theirs no more. Open assignments (the card is
-- not resolved yet) and the seat's rows on `channel` channels go;
-- assignments on resolved cards and DM rows stay as history.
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
  delete from public.card_assignees a
   using public.cards c
   where a.card_id = c.id and a.team_id = old.team_id and c.resolved_at is null;
  delete from public.channel_access ca
   using public.channels c
   where ca.channel_id = c.id and ca.team_id = old.team_id and c.kind = 'channel';
  delete from public.board_access ba where ba.team_id = old.team_id;
  delete from public.team_members s using public.teams t
   where t.id = s.team_id and t.workspace_id = v_ws and s.user_id = old.user_id;
  update public.teams
     set workspace_role = null, status_emoji = null, status_label = null,
         status_dnd = false, status_clear_at = null
   where id = old.team_id;
  -- No stamp: a departed seat must never count as the latest status. A
  -- second statement, because the stamp trigger sets it on the first.
  update public.teams set status_updated_at = null where id = old.team_id;
  return null;
end;
$$;

-- ---------------------------------------------------------------------
-- Account deletion with the 30-day grace (ADR-0033 point 2).
-- ---------------------------------------------------------------------

-- A separate table, not a column on the peer-readable account row:
-- pending deletion is between the account and the purge, not public.
create table public.account_deletions (
  account_id   uuid primary key references public.accounts (id) on delete cascade,
  requested_at timestamptz not null default now()
);

alter table public.account_deletions enable row level security;

-- Only the purge (definer) and the sign-in cancel (definer) touch the
-- table; the account row is not even readable by its owner.
revoke all on public.account_deletions from public, anon, authenticated;

-- The ask. Definer: the pending-deletion table is not even readable by
-- its owner (RLS grants nothing), and the same function re-checks what
-- the old client-side delete did. Refuses what the cascade could not
-- survive, and drops this browser-and-every-other-device's push
-- subscriptions at once — a deletion request is not the moment to keep
-- ringing the bell.
create function public.request_account_deletion()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;

  -- An owned workspace with other members: deleting the account would
  -- hand a shared workspace an ownerless role. Transfer first.
  if exists (
    select 1 from public.workspace_members wm
     where wm.user_id = auth.uid() and wm.role = 'owner'
       and exists (select 1 from public.workspace_members other
                    where other.workspace_id = wm.workspace_id
                      and other.user_id <> auth.uid())
  ) then
    perform public.orb_raise('PRECONDITION',
      'transfer ownership of your shared workspaces first',
      jsonb_build_object('entity', 'workspace'));
  end if;

  -- A solo workspace holding content: the cascade would destroy it.
  -- Purge the boards or delete the workspaces first. The same rule the
  -- old client-side delete enforced: cards on owned-workspace boards.
  if exists (
    select 1 from public.workspace_members wm
     join public.boards b on b.workspace_id = wm.workspace_id
     join public.cards c on c.board_id = b.id
     where wm.user_id = auth.uid() and wm.role = 'owner'
       and not exists (select 1 from public.workspace_members other
                        where other.workspace_id = wm.workspace_id
                          and other.user_id <> auth.uid())
  ) then
    perform public.orb_raise('PRECONDITION',
      'your workspaces still hold content — purge those boards or delete the workspaces first',
      jsonb_build_object('entity', 'workspace'));
  end if;

  insert into public.account_deletions (account_id)
  values (auth.uid())
  on conflict (account_id) do update set requested_at = now();

  delete from public.push_subscriptions where user_id = auth.uid();
end;
$$;

-- The un-ask: signing in during the grace cancels (the trigger below
-- does it automatically; this is the same move, callable). Definer for
-- the same reason as the ask.
create function public.cancel_account_deletion()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  delete from public.account_deletions where account_id = auth.uid();
end;
$$;

revoke all on function public.request_account_deletion(), public.cancel_account_deletion()
  from public, anon;
grant execute on function public.request_account_deletion(), public.cancel_account_deletion()
  to authenticated;

-- Signing in during the grace cancels the request (ADR-0033: "signing
-- in cancels it") — a fresh last_sign_in_at is the sign-in event.
create function public.cancel_deletion_on_sign_in()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.last_sign_in_at is distinct from old.last_sign_in_at then
    delete from public.account_deletions where account_id = new.id;
  end if;
  return new;
end;
$$;

create trigger cancel_deletion_on_sign_in
  after update of last_sign_in_at on auth.users
  for each row
  execute function public.cancel_deletion_on_sign_in();

-- The nightly purge. Ownership first (a sole owner's seats are handed
-- to the longest-serving remaining member, admins preferred), then the
-- auth user goes and the cascade does the rest — the same path a
-- pre-grace delete took, so solo workspaces die with their owner and
-- person teams keep their name.
create function public.purge_deleted_accounts()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account uuid;
  v_ws uuid;
  v_next uuid;
begin
  perform set_config('orbit.purge', 'on', true);
  for v_account in
    select d.account_id from public.account_deletions d
     where d.requested_at < now() - interval '30 days'
  loop
    -- Its own block: one account that cannot be removed is reported and
    -- tried again tomorrow, without holding back the others.
    begin
    for v_ws in
      select t.workspace_id from public.teams t
       where t.kind = 'person' and t.account_id = v_account
         and t.workspace_role = 'owner'
         and exists (select 1 from public.teams o
                      join public.team_members s on s.team_id = o.id
                     where o.kind = 'person' and o.workspace_id = t.workspace_id
                       and o.account_id <> v_account)
         and not exists (select 1 from public.teams o
                          join public.team_members os on os.team_id = o.id
                          where o.kind = 'person' and o.workspace_id = t.workspace_id
                            and o.workspace_role = 'owner' and o.account_id <> v_account)
    loop
      -- The longest-serving remaining member, admins preferred, takes
      -- the workspace. The seat exists (checked above), so the update
      -- matches exactly one row.
      select s.user_id into v_next
        from public.team_members s
        join public.teams t on t.id = s.team_id
       where t.workspace_id = v_ws and t.kind = 'person'
         and s.user_id <> v_account
       order by (t.workspace_role = 'admin') desc, s.created_at, s.user_id
       limit 1;
      update public.teams set workspace_role = 'owner'
       where kind = 'person' and workspace_id = v_ws and account_id = v_next;
    end loop;

    delete from auth.users where id = v_account;
    -- The FK cascade removes the account_deletions row.
    exception when others then
      raise warning 'could not purge account %: %', v_account, sqlerrm;
    end;
  end loop;
  perform set_config('orbit.purge', '', true);
end;
$$;

revoke all on function public.purge_deleted_accounts() from public, anon, authenticated;
grant execute on function public.purge_deleted_accounts() to service_role;

-- Deleting after the grace is a promise to the person, so a database
-- that cannot schedule it fails here, loudly.
create extension if not exists pg_cron;

-- 17:03 UTC, daily. Scheduling an existing name replaces that job.
select cron.schedule('purge-deleted-accounts', '3 17 * * *',
                     'select public.purge_deleted_accounts()');

-- Agents lose their seat the moment the grace starts: a pending
-- account's PAT answers FORBIDDEN for every op.
CREATE OR REPLACE FUNCTION public.mcp_exec(p_user_id uuid, p_op text, p_arg jsonb DEFAULT '{}'::jsonb, p_workspace_ids uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb, p_token_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  -- The thin dispatcher (ADR-5): every op is a one-line dispatch to its
  -- per-op function — this head only prepares the shared session context.
  v_scope uuid[];
begin
  -- Agent provenance: every insert this function makes is agent-made.
  -- The BEFORE INSERT triggers on events / board_messages /
  -- card_comments / notifications read this transaction-local flag and
  -- stamp NEW.agent — future insert sites are marked automatically.
  perform set_config('orbit.agent', 'true', true);
  if p_user_id is null or not exists (select 1 from public.accounts where id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- A pending account is on its way out (0145): no agent acts for it.
  if exists (select 1 from public.account_deletions d where d.account_id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'this account is scheduled for deletion',
                             jsonb_build_object('entity', 'user'));
  end if;

  -- Become the PAT's user: everything below obeys RLS as the web UI does.
  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user_id, 'role', 'authenticated')::text,
    true
  );

  -- The connection's workspace boundary (0089, fail-closed):
  --   NULL       unrestricted: legacy tokens with no workspace_scope;
  --   {a, b}     only those workspaces;
  --   {}         NO workspace: a per-workspace token with only the
  --              account ("*") bucket.
  -- A legacy token (p_ws_ops null) that arrives with an empty array is
  -- read as NULL, so an edge function deployed before 0089 (which sent
  -- [] for "unrestricted") keeps working during the rollout window.
  v_scope := case
    when p_ws_ops is null and coalesce(cardinality(p_workspace_ids), 0) = 0 then null
    else coalesce(p_workspace_ids, '{}'::uuid[])
  end;

  case p_op
    -- ── reads ────────────────────────────────────────────────────────────
    when 'list_boards' then
      return public.mcp_list_boards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_board' then
      return public.mcp_get_board(p_user_id, p_arg, v_scope, p_ws_ops);

    -- Legacy shape kept so existing agent flows don't break silently:
    -- board + lists + cards + ALL messages in one payload. Unbounded —
    -- prefer get_board + get_cards + list_board_messages.
    when 'get_board_full' then
      return public.mcp_get_board_full(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_cards' then
      return public.mcp_get_cards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_board_messages' then
      return public.mcp_list_board_messages(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_card_events' then
      return public.mcp_get_card_events(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_comments' then
      return public.mcp_list_comments(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_me' then
      return public.mcp_get_me(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_user' then
      return public.mcp_get_user(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_workspace_members' then
      return public.mcp_list_workspace_members(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_pending_invites' then
      return public.mcp_list_pending_invites(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_me' then
      return public.mcp_update_me(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── workspaces ──────────────────────────────────────────────────────
    when 'list_workspaces' then
      return public.mcp_list_workspaces(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_teams' then
      return public.mcp_list_teams(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_notifications' then
      return public.mcp_list_notifications(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_notification_read' then
      return public.mcp_mark_notification_read(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_notification_unread' then
      return public.mcp_mark_notification_unread(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_all_notifications_read' then
      return public.mcp_mark_all_notifications_read(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'search' then
      return public.mcp_search(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_board' then
      return public.mcp_create_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_board' then
      return public.mcp_rename_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_board' then
      return public.mcp_delete_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'revive_board' then
      return public.mcp_revive_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_board' then
      return public.mcp_update_board(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── lists ───────────────────────────────────────────────────────────
    when 'create_list' then
      return public.mcp_create_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_list' then
      return public.mcp_rename_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_list' then
      return public.mcp_delete_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_list' then
      return public.mcp_update_list(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── cards ───────────────────────────────────────────────────────────
    when 'create_card' then
      return public.mcp_create_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_card' then
      return public.mcp_update_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'move_card' then
      return public.mcp_move_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_card' then
      return public.mcp_delete_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'resolve_card' then
      return public.mcp_resolve_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'unresolve_card' then
      return public.mcp_unresolve_card(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── comments + board chat ────────────────────────────────────────────
    when 'add_comment' then
      return public.mcp_add_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'edit_comment' then
      return public.mcp_edit_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_comment' then
      return public.mcp_delete_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'post_board_message' then
      return public.mcp_post_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'edit_board_message' then
      return public.mcp_edit_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_board_message' then
      return public.mcp_delete_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_workspace' then
      return public.mcp_create_workspace(p_user_id, p_arg, v_scope, p_ws_ops, p_token_id);

    when 'invite_member' then
      return public.mcp_invite_member(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_team' then
      return public.mcp_create_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_team' then
      return public.mcp_update_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'add_team_member' then
      return public.mcp_add_team_member(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_team_member' then
      return public.mcp_remove_team_member(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── tags ─────────────────────────────────────────────────────────────
    when 'list_tags' then
      return public.mcp_list_tags(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_tag' then
      return public.mcp_create_tag(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_tag' then
      return public.mcp_rename_tag(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'merge_tags' then
      return public.mcp_merge_tags(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── mention access flow ─────────────────────────────────────────────
    when 'check_mention_access' then
      return public.mcp_check_mention_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'grant_board_access' then
      return public.mcp_grant_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'request_board_access' then
      return public.mcp_request_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'resolve_access_request' then
      return public.mcp_resolve_access_request(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── status ───────────────────────────────────────────────────────────
    when 'set_status' then
      return public.mcp_set_status(p_user_id, p_arg, v_scope, p_ws_ops);

    else
      perform public.orb_raise('VALIDATION', 'unknown op', jsonb_build_object('op', p_op));
  end case;
end;
$function$;

revoke all on function public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid)
  from public, anon;
grant execute on function public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid)
  to service_role;

-- ---------------------------------------------------------------------
-- Functions that named `profiles` are re-stated against `accounts`.
-- Bodies are the latest definitions with only the table name (and the
-- dropped username field, where it appeared) changed.
-- ---------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  insert into public.accounts (id, email, display_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'name', ''),
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      split_part(new.email, '@', 1)
    ),
    public.auth_avatar_url(new.raw_user_meta_data)
  )
  on conflict (id) do nothing;
  return new;
end;
$function$;

create or replace function public.sync_passkey_flag()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'INSERT' then
    update public.accounts set has_passkey = true where id = new.user_id;
  elsif tg_op = 'DELETE' then
    update public.accounts a
       set has_passkey = exists (
         select 1 from auth.webauthn_credentials c
          where c.user_id = old.user_id
       )
     where a.id = old.user_id;
  end if;
  return null;
end;
$function$;

create or replace function public.sync_profile_avatar()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  update public.accounts
  set avatar_url = public.auth_avatar_url(new.raw_user_meta_data)
  where id = new.id
    and avatar_url is distinct from public.auth_avatar_url(new.raw_user_meta_data);
  return new;
end;
$function$;

create or replace function public.bump_workspace_revision()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_ws uuid;
begin
  -- accounts first, BEFORE touching any record field: the fan-out bump
  -- is its own shape (every workspace the person belongs to), and the
  -- plpgsql trap (0131) says branch before planning `new.<col>`.
  if TG_TABLE_NAME = 'accounts' then
    -- Only a display-field change is a workspace event (see the header):
    -- a theme write must not churn every member's revision.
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

create or replace function public.membership_changed()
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
    if v_op <> 'update' then
      insert into public.events (
        workspace_id, actor_id, subject, kind, entity_type, entity_id, audience)
      values (
        v_ws, public.person_of(v_ws, auth.uid()), v_team,
        case when v_op = 'insert' then 'member_joined' else 'member_left' end,
        'workspace', v_ws, 'workspace');
    end if;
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

  if exists (select 1 from public.accounts a where a.id = v_user) then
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

create or replace function public.rt_user_broadcast_invite()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_email text;
  v_user  uuid;
  v_id    uuid;
  v_topic text;
  v_op    text;
begin
  v_id := coalesce(new.id, old.id);

  if TG_OP = 'UPDATE' then
    -- Only the accept transition wakes the invitee's inbox (the #140
    -- parity): a re-invite re-arm or a same-status touch is silent on
    -- the personal topic (0132's workspace-topic notice already covers
    -- the workspace's admins; email carries the resend).
    if old.status = 'pending' and new.status = 'accepted' then
      v_op := 'update';
    else
      return null;
    end if;
  else
    v_op := lower(TG_OP);
  end if;

  v_email := lower(coalesce(new.email, old.email));

  -- Resolve the invitee's personal topic from the invite's email (the
  -- 0099 accept-binding comparison, lower() on both sides). No account
  -- for the email = a pre-signup invite = no personal topic: skip.
  select a.id into v_user
  from public.accounts a
  where lower(a.email) = v_email
  limit 1;

  if v_user is null then
    return null;
  end if;

  v_topic := 'user:' || v_user;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'workspace_invite', 'id', v_id, 'op', v_op),
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$function$;

create or replace function public.rt_user_broadcast_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_user  uuid;
  v_id    uuid;
  v_topic text;
  v_op    text;
begin
  v_user := coalesce(new.account_id, old.account_id);
  v_id   := coalesce(new.id, old.id);
  v_op   := lower(TG_OP);

  -- A dead recipient (the account-delete cascade removing the inbox
  -- rows): no personal topic worth waking — skip.
  if v_user is null
     or not exists (select 1 from public.accounts a where a.id = v_user) then
    return null;
  end if;

  v_topic := 'user:' || v_user;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'notification', 'id', v_id, 'op', v_op),
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$function$;

create or replace function public.rt_user_broadcast_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if new.theme is not distinct from old.theme
     and new.display_name is not distinct from old.display_name
     and new.avatar_url is not distinct from old.avatar_url then
    return null;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'user_profile', 'id', new.id, 'op', 'update'),
      'update', 'user:' || new.id, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$function$;

create or replace function public.mcp_get_me(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'profile', (select to_jsonb(a) from public.accounts a where a.id = p_user_id),
    'status', public.get_my_status()
  ));

end;
$function$;

create or replace function public.mcp_get_user(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Peers RLS: only users the caller may see resolve.
  if not exists (
    select 1 from public.accounts ac
    where ac.id = (p_arg->>'user_id')::uuid
  ) then
    perform public.orb_raise('NOT_FOUND', 'user not found or not visible', jsonb_build_object('entity', 'user'));
  end if;
  return jsonb_build_object('ok', true, 'data', (
    select jsonb_build_object(
      'id', ac.id, 'display_name', ac.display_name,
      'email', ac.email, 'avatar_url', ac.avatar_url, 'created_at', ac.created_at
    )
    from public.accounts ac where ac.id = (p_arg->>'user_id')::uuid
  ));

end;
$function$;

create or replace function public.mcp_update_me(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'update_me', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  -- The app's profile edit: display name only (avatar is a file upload).
  if p_arg ? 'display_name' then
    if nullif(btrim(p_arg->>'display_name'), '') is null
       and p_arg->>'allow_empty' is distinct from 'true' then
      perform public.orb_raise('VALIDATION', 'display name cannot be empty');
    end if;
    update public.accounts set display_name = left(btrim(p_arg->>'display_name'), 80)
    where id = p_user_id;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('display_name', (select display_name from public.accounts where id = p_user_id)));

end;
$function$;

create or replace function public.log_board_mentions(p_body text, p_where text, p_board_id uuid, p_card_id uuid default null::uuid, p_source_id uuid default null::uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_person uuid;
  v_actor_name text;
  v_source_name text;
  v_card_title text;
  v_count integer := 0;
  v_target record;
  v_msg text;
  v_hash text;
  v_op uuid;
begin
  v_actor := auth.uid();
  if p_where not in ('chat', 'comment', 'description') then
    raise exception 'unknown mention source: %', p_where;
  end if;
  if v_actor is null or p_board_id is null then
    return 0;
  end if;
  if (p_where in ('comment', 'description') and p_card_id is null)
     or (p_where in ('chat', 'comment') and p_source_id is null) then
    return 0;
  end if;
  -- The anchor must be real and sit where the caller says it does.
  if p_where = 'chat' then
    if not exists (
      select 1 from public.messages m
      where m.id = p_source_id and m.board_id = p_board_id and m.card_id is null
        and m.deleted_at is null
    ) then
      return 0;
    end if;
  elsif p_where = 'comment' then
    if not exists (
      select 1 from public.messages cm
      where cm.id = p_source_id and cm.card_id = p_card_id and cm.deleted_at is null
    ) then
      return 0;
    end if;
  else
    if not exists (select 1 from public.cards c where c.id = p_card_id) then
      return 0;
    end if;
  end if;

  select name into v_source_name from public.boards where id = p_board_id;
  if p_card_id is not null then
    select title into v_card_title from public.cards where id = p_card_id;
  end if;
  -- The actor's display name (email prefix as the fallback) — the body
  -- names who mentioned the board, not just the chat header.
  select coalesce(nullif(a.display_name, ''), split_part(a.email, '@', 1))
    into v_actor_name
    from public.accounts a
   where a.id = v_actor;
  v_actor_name := coalesce(v_actor_name, 'someone');

  -- The backlinks are system-authored (0118): exempt from the message
  -- creation limit for this loop only. The flag wraps the whole loop —
  -- a reset between the insert and FOUND would clobber it — and is
  -- transaction-local, so the caller's own writes still count.
  perform set_config('orbit.rate_exempt', 'on', true);
  for v_target in
    select distinct b.id, b.name, b.workspace_id
    from regexp_matches(coalesce(p_body, ''),
                        '\]\(board:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
    join public.boards b on b.id = m[1]::uuid
    -- A board mentioned in its own chat is not news.
    where b.id is distinct from p_board_id
  loop
    -- Posting to a board's chat needs edit access there.
    if public.user_board_access(v_target.id) is distinct from 'edit' then
      continue;
    end if;

    v_person := public.person_of(v_target.workspace_id, v_actor);

    -- The board label is neutral ("a board"): the renderer resolves the
    -- real name for viewers who can reach it — the name is NOT stored in
    -- the body, because every member of this board reads the raw text.
    -- The ?m/?c/?e suffixes thread the source anchor to the chip click.
    v_msg := case p_where
      when 'chat' then
        '[@' || v_actor_name || '](team:' || v_person || ') mentioned this board in the [a board](board:' || p_board_id || '?m=' || p_source_id || ') chat'
      when 'comment' then
        '[@' || v_actor_name || '](team:' || v_person || ') mentioned this board in a comment on [#' || coalesce(v_card_title, 'a card') || '](card:' || p_card_id || '?c=' || p_source_id || ')'
      else
        '[@' || v_actor_name || '](team:' || v_person || ') mentioned this board in [#' || coalesce(v_card_title, 'a card') || '](card:' || p_card_id || '?e=description)'
    end;

    -- Deterministic client_op: one backlink message per (source, target)
    -- pair, however many retries or re-edits follow. ON CONFLICT is the
    -- atomic backstop on top of the exists check — concurrent callers
    -- can no longer double-post.
    v_hash := md5('board-mention:' || p_where || ':' || coalesce(p_source_id::text, '') || ':' || v_target.id::text);
    v_op := substr(v_hash, 1, 8) || '-' || substr(v_hash, 9, 4) || '-' ||
            substr(v_hash, 13, 4) || '-' || substr(v_hash, 17, 4) || '-' ||
            substr(v_hash, 21, 12);

    insert into public.messages (channel_id, author, body, seq, client_op)
    select c.id, v_person, v_msg, public.next_message_seq(c.id), v_op
    from public.channels c
    where c.kind = 'board' and c.board_id = v_target.id
    on conflict (client_op) where client_op is not null do nothing;
    if found then
      v_count := v_count + 1;
    end if;
  end loop;
  perform set_config('orbit.rate_exempt', '', true);

  return v_count;
end;
$function$;

create or replace function public.mcp_check_mention_access(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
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
        'name', (select ac.display_name from public.accounts ac where ac.id = x::uuid)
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

create or replace function public.mcp_grant_board_access(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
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
    and exists (select 1 from public.accounts ac where ac.id = x::uuid);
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

create or replace function public.mcp_request_board_access(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_board_id uuid;
  v_ws uuid;
  v_body text;
  v_users uuid[];
  v_teams uuid[];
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
       or not public.mcp_op_ok(p_ws_ops, 'request_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if v_ws is null then perform public.orb_raise('NOT_FOUND', 'board not found', jsonb_build_object('entity', 'board')); end if;
  v_body := case when p_arg ? 'body' then left(p_arg->>'body', 200) end;
  -- Valid subjects only (strict uuids that exist as accounts/teams).
  create temp table if not exists mcp_req_subjects (kind text, subject uuid, primary key (kind, subject)) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  delete from mcp_req_subjects where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_req_subjects
  select 'user', x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.accounts ac where ac.id = x::uuid);
  insert into mcp_req_subjects
  select 'team', x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.teams t where t.id = x::uuid);
  if (select count(*) from mcp_req_subjects)
     < jsonb_array_length(coalesce(p_arg->'user_ids', '[]'::jsonb))
       + jsonb_array_length(coalesce(p_arg->'team_ids', '[]'::jsonb)) then
    perform public.orb_raise('NOT_FOUND', 'unknown user or team in the request', jsonb_build_object('entity', 'team'));
  end if;
  -- Ask every workspace owner/admin except the caller, per subject —
  -- but only when a PENDING request for the same (board, subject)
  -- doesn't already exist (repeat calls must not spam). The rows are
  -- derived from the membership rows by the ask's definer writer.
  select coalesce(array_agg(subject), '{}'::uuid[]) into v_users
  from mcp_req_subjects where kind = 'user';
  select coalesce(array_agg(subject), '{}'::uuid[]) into v_teams
  from mcp_req_subjects where kind = 'team';
  v_push := public.notify_access_requests(v_board_id, v_users, v_teams,
                                          nullif(p_arg->>'card_id', '')::uuid, v_body);
  -- 'asked' is what THIS call actually sent, not the admin count.
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('asked', jsonb_array_length(v_push)), 'notifications', v_push);

end;
$function$;

create or replace function public.mcp_list_teams(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_ws uuid;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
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
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'list_teams', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'description', p.description,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'user_id', tm.user_id,
            'display_name', (select ac.display_name from public.accounts ac where ac.id = tm.user_id),
            'role', tm.role
          ) order by tm.user_id)
          from public.team_members tm where tm.team_id = p.id
        ), '[]'::jsonb)
      ) order by p.created_at, p.id)
      from (
        select t.id, t.name, t.description, t.created_at
        from public.teams t
        where t.workspace_id = v_ws and t.kind = 'group' and t.deactivated_at is null
          and (v_cur_key is null or (t.created_at, t.id) >= (v_cur_key::timestamptz, v_cur_id))
        order by t.created_at asc, t.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select t.created_at::text || '|' || t.id::text
      from public.teams t
      where t.workspace_id = v_ws and t.kind = 'group' and t.deactivated_at is null
        and (v_cur_key is null or (t.created_at, t.id) >= (v_cur_key::timestamptz, v_cur_id))
      order by t.created_at asc, t.id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

create or replace function public.mcp_list_workspace_members(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_ws uuid;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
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
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'list_workspace_members', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id, 'person_id', public.person_of(v_ws, p.id), 'display_name', p.display_name,
          'email', p.email, 'avatar_url', p.avatar_url,
          'workspace_role', p.role, 'member_since', p.created_at
        )
        order by p.created_at, p.id
      )
      from (
        select ac.id, ac.display_name, ac.email, ac.avatar_url,
               wm.role, wm.created_at
        from public.workspace_members wm
        join public.accounts ac on ac.id = wm.user_id
        where wm.workspace_id = v_ws
          and (v_cur_key is null or (wm.created_at, wm.user_id) >= (v_cur_key::timestamptz, v_cur_id))
        order by wm.created_at asc, wm.user_id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select wm.created_at::text || '|' || wm.user_id::text
      from public.workspace_members wm
      where wm.workspace_id = v_ws
        and (v_cur_key is null or (wm.created_at, wm.user_id) >= (v_cur_key::timestamptz, v_cur_id))
      order by wm.created_at asc, wm.user_id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

create or replace function public.notify_access_requests(p_board_id uuid, p_user_ids uuid[], p_team_ids uuid[], p_card_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_ws    uuid;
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
  select b.workspace_id into v_ws from public.boards b where b.id = p_board_id;
  -- The click target belongs to the board the request is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- Subjects that name a person or a team, nothing else — and only
  -- ones the caller can see (the accounts/teams policies restated).
  -- The op validated the same rules under the caller's own RLS; the
  -- writer states them for a direct call.
  select coalesce(array_agg(u order by u), '{}'::uuid[]) into v_users
  from unnest(coalesce(p_user_ids, '{}'::uuid[])) as u
  where exists (select 1 from public.accounts ac where ac.id = u)
    and (
      u = auth.uid()
      or exists (
        select 1 from public.workspace_members me
        join public.workspace_members them
          on them.workspace_id = me.workspace_id
        where me.user_id = auth.uid() and them.user_id = u
      )
    );
  select coalesce(array_agg(t order by t), '{}'::uuid[]) into v_teams
  from unnest(coalesce(p_team_ids, '{}'::uuid[])) as t
  where exists (select 1 from public.teams te where te.id = t)
    and exists (
      select 1 from public.workspace_members me
      where me.user_id = auth.uid()
        and me.workspace_id = (select te2.workspace_id
                                from public.teams te2 where te2.id = t)
    );

  -- The rows the ask justifies, resolved once and inserted from the
  -- same set (never a re-query).
  select coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', wm.user_id, 'kind', 'access_request', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', s.uid, 'subject_team_id', null, 'body', left(p_body, 200))
           order by wm.user_id, s.uid)
    from public.workspace_members wm
    cross join unnest(v_users) as s(uid)
    where wm.workspace_id = v_ws
      and wm.role in ('owner', 'admin')
      and wm.user_id <> auth.uid()
      and not public.access_request_pending(p_board_id, s.uid, null)
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', wm.user_id, 'kind', 'access_request', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', s.tid, 'body', left(p_body, 200))
           order by wm.user_id, s.tid)
    from public.workspace_members wm
    cross join unnest(v_teams) as s(tid)
    where wm.workspace_id = v_ws
      and wm.role in ('owner', 'admin')
      and wm.user_id <> auth.uid()
      and not public.access_request_pending(p_board_id, null, s.tid)
  ), '[]'::jsonb)
  into v_rows;

  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select (r->>'user_id')::uuid, 'access_request', p_card_id, p_board_id, auth.uid(),
         (r->>'subject_id')::uuid, (r->>'subject_team_id')::uuid, left(p_body, 200)
  from jsonb_array_elements(v_rows) as r
    ) as x(user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body)));
  return v_rows;
end;
$function$;

create or replace function public.notify_workspace_invite(p_workspace_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_user uuid;
  v_name text;
  v_token text;
begin
  if auth.uid() is null or p_workspace_id is null or coalesce(p_email, '') = '' then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The same right the invite flow itself holds: workspace owners and
  -- admins invite people.
  if coalesce(public.user_workspace_role(p_workspace_id), '') not in ('owner', 'admin') then
    perform public.orb_raise('NOT_FOUND', 'workspace not found or no access', jsonb_build_object('entity', 'workspace'));
  end if;
  -- Everything from the invite row: the invited account, the
  -- workspace name, and the token's own path (same-origin, so the
  -- stored link can never point anywhere but the app).
  select ac.id into v_user
  from public.accounts ac
  where ac.email = p_email;
  select w.name, i.token into v_name, v_token
  from public.workspaces w
  join public.workspace_invites i on i.workspace_id = w.id
  where w.id = p_workspace_id
    and i.email = p_email
    and i.status = 'pending'
    and (i.expires_at is null or i.expires_at > now());
  if v_user is null or v_token is null then
    return;  -- no account for that email, or no live invite: nothing to say
  end if;
  perform public.notify((
    select jsonb_agg(to_jsonb(x) || jsonb_build_object('workspace_id', p_workspace_id))
    from (
      values (v_user, 'invite', auth.uid(), v_name, '/invite/' || v_token)
    ) as x(user_id, kind, actor_id, body, href)));
end;
$function$;

create or replace function public.post_message(p_channel_id uuid, p_body text, p_client_op uuid default null::uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_account uuid := auth.uid();
  v_channel public.channels%rowtype;
  v_access  text;
  v_person  uuid;
  v_id      uuid;
  v_created timestamptz;
  v_new     boolean := false;
  v_where   text;
  v_mention jsonb := '{}'::jsonb;
  v_author  text;
  v_avatar  text;
begin
  if v_account is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select * into v_channel from public.channels where id = p_channel_id;
  v_access := public.user_channel_access(p_channel_id);
  if v_access is null then
    perform public.orb_raise('NOT_FOUND', 'conversation not found or no access', jsonb_build_object('entity', 'channel'));
  end if;
  if v_access = 'read' then
    perform public.orb_raise('READ_ONLY', 'Board chat: read-only — you only have VIEW access to this board. Card comments still work; posting to the board chat does not.', jsonb_build_object('entity', 'board'));
  end if;
  v_where := case when v_channel.card_id is null then 'chat' else 'comment' end;
  if nullif(btrim(coalesce(p_body, '')), '') is null then
    perform public.orb_raise('VALIDATION',
      case v_where when 'chat' then 'Message cannot be empty' else 'Comment cannot be empty' end,
      jsonb_build_object('entity', case v_where when 'chat' then 'message' else 'comment' end));
  end if;
  v_person := public.person_of(v_channel.workspace_id, v_account);

  -- A repeat of a send already stored answers with that message and does
  -- nothing else (an offline replay, a lost reply).
  if p_client_op is not null then
    select m.id, m.created_at into v_id, v_created
    from public.messages m
    where m.client_op = p_client_op and m.author = v_person;
  end if;
  if v_id is null then
    insert into public.messages (channel_id, author, body, seq, client_op)
    values (p_channel_id, v_person, left(p_body, 4000),
            public.next_message_seq(p_channel_id), p_client_op)
    on conflict (client_op) where client_op is not null do nothing
    returning id, created_at into v_id, v_created;
    v_new := v_id is not null;
    if v_id is null then
      select m.id, m.created_at into v_id, v_created
      from public.messages m
      where m.client_op = p_client_op and m.author = v_person;
      if v_id is null then
        perform public.orb_raise('CONFLICT', 'that client_op is already in use');
      end if;
    end if;
  end if;

  if v_new then
    perform public.log_event(
      v_account,
      case v_where when 'chat' then 'chat.message' else 'comment.created' end,
      case v_where when 'chat' then 'message' else 'comment' end,
      v_id, v_channel.board_id, null,
      case v_where when 'chat' then '{}'::jsonb
           else jsonb_build_object('card_id', v_channel.card_id) end);
    -- Best effort: neither a notification nor a backlink loses a message.
    begin
      v_mention := case v_where
        when 'chat' then public.notify_board_message_mentions(v_id)
        else public.notify_comment_mentions(v_id) end;
    exception when others then
      raise warning 'message notifications failed: %', sqlerrm;
      v_mention := '{}'::jsonb;
    end;
    begin
      perform public.log_card_mentions(p_body, v_where, v_channel.board_id, v_channel.card_id, v_id);
      perform public.log_board_mentions(p_body, v_where, v_channel.board_id, v_channel.card_id, v_id);
    exception when others then
      raise warning 'message backlinks failed: %', sqlerrm;
    end;
  end if;

  select coalesce(nullif(a.display_name, ''), 'Someone'), nullif(a.avatar_url, '')
    into v_author, v_avatar
  from public.accounts a where a.id = v_account;

  return jsonb_build_object(
    'id', v_id,
    'message', jsonb_build_object('id', v_id, 'created_at', v_created,
                                  'author_id', v_account, 'author_name', v_author,
                                  'avatar_url', v_avatar),
    'delivered_mentions', coalesce((
      select jsonb_agg(distinct t->>'user_id' order by (t->>'user_id'))
      from jsonb_array_elements(coalesce(v_mention->'loud', '[]'::jsonb)) t), '[]'::jsonb),
    'withheld_mentions', jsonb_build_object(
      'users', coalesce(v_mention->'withheld_users', '[]'::jsonb),
      'teams', coalesce(v_mention->'withheld_teams', '[]'::jsonb)),
    -- The loud rows just filed, for web push.
    'notifications', coalesce(v_mention->'loud', '[]'::jsonb));
end;
$function$;

revoke execute on function public.handle_new_user(), public.sync_passkey_flag(),
  public.sync_profile_avatar(), public.bump_workspace_revision(),
  public.membership_changed(), public.rt_user_broadcast_invite(),
  public.rt_user_broadcast_notification(), public.rt_user_broadcast_profile(),
  public.mcp_get_me(uuid, jsonb, uuid[], jsonb),
  public.mcp_get_user(uuid, jsonb, uuid[], jsonb),
  public.mcp_update_me(uuid, jsonb, uuid[], jsonb),
  public.log_board_mentions(text, text, uuid, uuid, uuid),
  public.mcp_check_mention_access(uuid, jsonb, uuid[], jsonb),
  public.mcp_grant_board_access(uuid, jsonb, uuid[], jsonb),
  public.mcp_request_board_access(uuid, jsonb, uuid[], jsonb),
  public.mcp_list_teams(uuid, jsonb, uuid[], jsonb),
  public.mcp_list_workspace_members(uuid, jsonb, uuid[], jsonb),
  public.notify_access_requests(uuid, uuid[], uuid[], uuid, text),
  public.notify_workspace_invite(uuid, text),
  public.post_message(uuid, text, uuid)
  from public, anon;
grant execute on function
  public.mcp_get_me(uuid, jsonb, uuid[], jsonb),
  public.mcp_get_user(uuid, jsonb, uuid[], jsonb),
  public.mcp_update_me(uuid, jsonb, uuid[], jsonb),
  public.mcp_check_mention_access(uuid, jsonb, uuid[], jsonb),
  public.mcp_grant_board_access(uuid, jsonb, uuid[], jsonb),
  public.mcp_request_board_access(uuid, jsonb, uuid[], jsonb),
  public.mcp_list_teams(uuid, jsonb, uuid[], jsonb),
  public.mcp_list_workspace_members(uuid, jsonb, uuid[], jsonb),
  public.post_message(uuid, text, uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------------
-- The dead schema of the first year goes.
-- ---------------------------------------------------------------------

-- card_attachments (audit A-53, decided in the data-model RFC): nothing
-- has ever written a row or an object. If a database has either, the
-- migration stops rather than destroying data silently.
do $$
begin
  if exists (select 1 from public.card_attachments limit 1) then
    raise exception 'card_attachments is not empty — drain it before applying 0145';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'card-attachments' limit 1) then
    raise exception 'the card-attachments bucket is not empty — drain it before applying 0145';
  end if;
end
$$;

drop table public.card_attachments;
-- The bucket row: storage blocks direct deletes by design; this is the
-- documented escape hatch (storage.allow_delete_query), used for a
-- bucket already proven empty above.
do $$
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.buckets where id = 'card-attachments';
  perform set_config('storage.allow_delete_query', 'false', true);
end
$$;

-- board_counters: a board has belonged to a workspace since 0023 and
-- numbering runs on workspace_counters; the per-board fallback is dead.
-- Every board has a workspace (checked in 0142's rehearsal), so the
-- column becomes a real constraint and the fallback goes.
alter table public.boards alter column workspace_id set not null;

create or replace function public.assign_card_number()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v integer;
  v_ws uuid;
begin
  if new.number is not null then
    return new; -- explicit numbers (backfills) pass through
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = new.board_id;
  insert into public.workspace_counters (workspace_id, next_number)
  values (v_ws, 2)
  on conflict (workspace_id)
    do update set next_number = public.workspace_counters.next_number + 1
  returning next_number into v;
  new.number := v - 1;
  return new;
end;
$$;

drop table public.board_counters;
