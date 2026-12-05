-- 0132: rt v2 — workspace topic triggers and the workspace revision counter
-- (card #286, PR 1 of 1. ADR-0030 D2, D3, D6 + the payload table;
-- 0130/0131 are the templates — the same coalesce-1 topic read, the same
-- exception-guarded private=true realtime.send, the same pinned key sets,
-- 0032 is the revision-counter pattern.)
--
-- Every workspace-scoped write below now emits ONE typed envelope per row
-- on `workspace:<workspaceId>:<currentVersion>` (the 0128 coalesce-1
-- read), and every send is PRIVATE (`realtime.send(payload, op, topic,
-- true)`, PR #333's finding) and exception-guarded (A3).
--
-- D3 — the workspace revision counter. `workspace_revisions` mirrors
-- `board_revisions` (0032): one row per workspace, bumped by a trigger in
-- the same transaction as the change (A4), read at broadcast time so the
-- envelope's `rev` is the COMMITTED value. The bump triggers are named
-- `bump_workspace_revision_*` — 'b' sorts before 'rt_*', so on every
-- table the bump has landed before the broadcast reads the table (the
-- 0130 ordering rule; the functions read the table, never cache).
-- Bump scope: EVERY change that broadcasts on the workspace topic —
-- workspaces, workspace_members, teams, team_members, tags,
-- workspace_invites, boards (the workspace-topic notice), board_access /
-- board_team_access (their workspace-topic notice), and profiles
-- (fan-out, below).
--
-- The payload table (ADR-0030, columns read from the live schema,
-- information_schema checked 2026-12-05):
--   workspace topic, FULL ROW + rev:
--     * workspaces        — entity workspace,        row {id, name, slug,
--                           owner_id, invite_domains, board_creation,
--                           created_at}
--     * workspace_members — entity workspace_member, row {workspace_id,
--                           user_id, role, created_at}; composite PK, the
--                           envelope's id is workspace_id
--     * teams             — entity team,             row {id, workspace_id,
--                           name, description, created_at}
--     * team_members      — entity team_member,      row {team_id, user_id,
--                           workspace_id, role, created_at}; composite PK,
--                           id is team_id (0131's shape, now with rev)
--     * tags              — entity tag,              row {id, workspace_id,
--                           name, description, created_at} (0131's shape,
--                           now with rev)
--   workspace topic, D2 id-only notice, exactly {entity, id, op} — no row,
--   no rev (the key set 0130 pinned for the boards notice; the card's
--   pinned set wins over the rev-everywhere note, the #285 precedent):
--     * workspace_invites — NEVER an email or token in any workspace
--       payload: the notice is the whole event (0004:60 holds email and
--       token; neither column is named anywhere in this file)
--     * boards — the workspace-topic half of the ADR's board+workspace
--       notice, which 0130 (board topic only) did not send yet; insert and
--       update only, the 0130 rule (a board DELETE takes the topic and
--       every subscriber's reason to care with it)
--   (board_access / board_team_access keep 0131's notices on both topics,
--   unchanged — their workspace-topic half is already exactly
--   {entity, id, op}.)
--   workspace topic, profiles FAN-OUT (full row, rev):
--     * profiles — entity profile, row {id, display_name, avatar_url}.
--       NEVER email (0001:28), username, theme, has_passkey, created_at.
--       profiles has no workspace_id: ONE event to EVERY workspace the
--       person belongs to (via workspace_members) — the database-level
--       replacement of the #321 relay workaround's server half. Fires on
--       insert and on updates that change a DISPLAY field only: a theme
--       or username write is not a workspace event and must not churn
--       every member's revision (the payload table lists display fields
--       only). A profile DELETE ships nothing — profiles are only deleted
--       by the user-delete cascade, which removes the person's
--       workspace_members rows in the same statement: the workspaces the
--       fan-out could name are the ones the person just left.
--
-- D6 — the feed-changed notice. The tags trigger ALSO emits an id-less
-- notice {entity: 'feed', op} on the same workspace topic, same event:
-- no entity id, no row, no rev. It tells the client its cached feed
-- window may be stale; the client refetches through the existing
-- debounced read. No feed content ever rides the topic. (Transport
-- note: realtime.send injects a generated uuid as `id` into any object
-- payload that lacks one — the stored feed notice is therefore
-- {entity, id, op} with a transport message uuid, never an entity id.
-- The decoder's id-optional feed rule covers it; every other envelope
-- here carries its own entity id, so the injection never touches them.)
--
-- One entity, one topic: tags ride the WORKSPACE topic only (0131's
-- binding). Nothing here sends on a board: topic.
--
-- Discrepancies (recorded on the card and in the PR):
--   * none against the ADR's column lists for these tables. The ADR's
--     payload table does not list `workspace_revisions` as a broadcast
--     entity, so the bump itself sends NO revision event (the board path
--     broadcasts board_revisions because the ADR lists it); the rev rides
--     each envelope. The table is also NOT added to the supabase_realtime
--     publication — no postgres_changes producer binds it today; the
--     workspace catch-up card decides that.
--
-- A2: every payload is an explicit column list — NEVER to_jsonb(NEW)
-- wholesale; no token, email or secret-shaped column is named in any
-- jsonb_build_object in this file. A3: every send is exception-guarded.
-- A4: revisions bump by trigger, same transaction, never app code.
-- Cascades: a workspace/team/board delete cascades children — the child
-- triggers fire after the parent row is gone, and a row whose workspace
-- can no longer be resolved is SKIPPED, the 0032/0130/0131 pattern (no
-- raise, no events on a topic nobody serves). A live-scope cascade emits
-- one event per child row.

-- ── D3: the workspace revision counter (the 0032 shape) ───────────────

create table if not exists public.workspace_revisions (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  revision     bigint not null default 0
);

-- Seed: one row per workspace, starting at 0 (the counter is new — there
-- is no legacy cursor to continue from, unlike 0032's activity head).
insert into public.workspace_revisions (workspace_id, revision)
select w.id, 0
from public.workspaces w
on conflict (workspace_id) do nothing;

alter table public.workspace_revisions enable row level security;

-- Members read the revision (the future catch-up cursor). Nobody writes
-- it directly — only the trigger below, which runs as the table owner.
drop policy if exists workspace_revisions_select on public.workspace_revisions;
create policy workspace_revisions_select on public.workspace_revisions
  for select using (public.user_workspace_role(workspace_id) is not null);

-- The bump: SECURITY DEFINER so every legitimate mutation path (member
-- editors, MCP tokens, the service role) bumps it without needing write
-- policies on workspace_revisions itself. search_path pinned for safety.
create or replace function public.bump_workspace_revision()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
  elsif TG_TABLE_NAME = 'workspace_members' then
    v_ws := coalesce(new.workspace_id, old.workspace_id);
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
  elsif TG_TABLE_NAME = 'board_team_access' then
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
$$;

revoke all on function public.bump_workspace_revision()
  from public, anon, authenticated;

-- The bump triggers: named bump_workspace_revision_* — 'b' sorts before
-- 'rt_*', so on every table the bump has run before any broadcast reads
-- workspace_revisions (the 0130 ordering rule; nothing here reads the
-- revision from TG arguments).
drop trigger if exists bump_workspace_revision_workspaces on public.workspaces;
create trigger bump_workspace_revision_workspaces
  after insert or update on public.workspaces
  for each row execute function public.bump_workspace_revision();

drop trigger if exists bump_workspace_revision_workspace_members on public.workspace_members;
create trigger bump_workspace_revision_workspace_members
  after insert or update or delete on public.workspace_members
  for each row execute function public.bump_workspace_revision();

drop trigger if exists bump_workspace_revision_workspace_invites on public.workspace_invites;
create trigger bump_workspace_revision_workspace_invites
  after insert or update or delete on public.workspace_invites
  for each row execute function public.bump_workspace_revision();

drop trigger if exists bump_workspace_revision_teams on public.teams;
create trigger bump_workspace_revision_teams
  after insert or update or delete on public.teams
  for each row execute function public.bump_workspace_revision();

drop trigger if exists bump_workspace_revision_team_members on public.team_members;
create trigger bump_workspace_revision_team_members
  after insert or update or delete on public.team_members
  for each row execute function public.bump_workspace_revision();

drop trigger if exists bump_workspace_revision_tags on public.tags;
create trigger bump_workspace_revision_tags
  after insert or update or delete on public.tags
  for each row execute function public.bump_workspace_revision();

drop trigger if exists bump_workspace_revision_boards on public.boards;
create trigger bump_workspace_revision_boards
  after insert or update on public.boards
  for each row execute function public.bump_workspace_revision();

drop trigger if exists bump_workspace_revision_board_access on public.board_access;
create trigger bump_workspace_revision_board_access
  after insert or update or delete on public.board_access
  for each row execute function public.bump_workspace_revision();

drop trigger if exists bump_workspace_revision_board_team_access on public.board_team_access;
create trigger bump_workspace_revision_board_team_access
  after insert or update or delete on public.board_team_access
  for each row execute function public.bump_workspace_revision();

drop trigger if exists bump_workspace_revision_profiles on public.profiles;
create trigger bump_workspace_revision_profiles
  after insert or update on public.profiles
  for each row execute function public.bump_workspace_revision();

-- ── workspace topic: tags and team_members (full row + rev, D6 feed) ──
-- The 0131 function, replaced in place: same tables, same triggers, same
-- rows — now carrying D3's rev, and tags adding D6's feed-changed notice.
create or replace function public.rt_workspace_broadcast_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws     uuid;
  v_rev    bigint;
  v_topic  text;
  v_op     text;
  v_entity text;
  v_id     uuid;
  v_row    jsonb;
  v_team   uuid;
begin
  -- Branch by table BEFORE touching any record field (the 0131 trap).
  if TG_TABLE_NAME = 'tags' then
    v_entity := 'tag';
    v_ws     := coalesce(new.workspace_id, old.workspace_id);
    v_id     := coalesce(new.id, old.id);
  else
    v_entity := 'team_member';
    v_team   := coalesce(new.team_id, old.team_id);
    v_ws     := coalesce(new.workspace_id, old.workspace_id,
                         (select t.workspace_id from public.teams t where t.id = v_team));
    v_id     := v_team; -- composite PK: the envelope's id is team_id
  end if;

  -- A dead workspace (a workspace DELETE cascading this row away) has no
  -- topic left: skip, the 0032/0130 pattern.
  if v_ws is null
     or not exists (select 1 from public.workspaces w where w.id = v_ws) then
    return null;
  end if;

  -- The committed revision: the bump trigger (bump_workspace_revision_*,
  -- name order before this trigger) has already run in this transaction —
  -- read the table, never cache.
  select wr.revision into v_rev
  from public.workspace_revisions wr
  where wr.workspace_id = v_ws;
  if v_rev is null then
    return null; -- no revision row, no catch-up cursor to serve
  end if;

  -- The live topic: 0128's coalesce-1 read, inline (the trigger
  -- functions are trigger-only and revoke EXECUTE).
  select 'workspace:' || v_ws || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'workspace' and tv.scope_id = v_ws
  ), 1)
  into v_topic;

  if TG_OP = 'DELETE' then
    v_op := 'delete'; -- the 0067 purge / a cascade: id only, no row
  else
    v_op := lower(TG_OP);
    if TG_TABLE_NAME = 'tags' then
      v_row := jsonb_build_object(
        'id',           new.id,
        'workspace_id', new.workspace_id,
        'name',         new.name,
        'description',  new.description,
        'created_at',   new.created_at);
    else -- team_members
      v_row := jsonb_build_object(
        'team_id',      new.team_id,
        'user_id',      new.user_id,
        'workspace_id', new.workspace_id,
        'role',         new.role,
        'created_at',   new.created_at);
    end if;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', v_entity, 'id', v_id, 'op', v_op, 'rev', v_rev)
        || case when v_row is null then '{}'::jsonb
                else jsonb_build_object('row', v_row) end,
      v_op, v_topic, true);
    -- D6: the id-less feed-changed notice — same topic, same event, no
    -- id, no row, no rev. Emitted from the tags trigger only.
    if TG_TABLE_NAME = 'tags' then
      perform realtime.send(
        jsonb_build_object('entity', 'feed', 'op', v_op),
        v_op, v_topic, true);
    end if;
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_workspace_broadcast_row()
  from public, anon, authenticated;

-- (tags and team_members keep 0131's triggers rt_broadcast_tags /
-- rt_broadcast_team_members — they now execute the replaced function.)

-- ── workspace topic: workspaces and workspace_members (full row + rev) ─
create or replace function public.rt_workspace_broadcast_full()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
  else
    v_entity := 'workspace_member';
    v_ws     := coalesce(new.workspace_id, old.workspace_id);
    v_id     := v_ws; -- composite PK: the envelope's id is workspace_id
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
        'owner_id',       new.owner_id,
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
    else -- workspace_members
      v_row := jsonb_build_object(
        'workspace_id', new.workspace_id,
        'user_id',      new.user_id,
        'role',         new.role,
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
$$;

revoke all on function public.rt_workspace_broadcast_full()
  from public, anon, authenticated;

drop trigger if exists rt_broadcast_workspaces on public.workspaces;
create trigger rt_broadcast_workspaces
  after insert or update on public.workspaces
  for each row execute function public.rt_workspace_broadcast_full();

drop trigger if exists rt_broadcast_teams on public.teams;
create trigger rt_broadcast_teams
  after insert or update or delete on public.teams
  for each row execute function public.rt_workspace_broadcast_full();

drop trigger if exists rt_broadcast_workspace_members on public.workspace_members;
create trigger rt_broadcast_workspace_members
  after insert or update or delete on public.workspace_members
  for each row execute function public.rt_workspace_broadcast_full();

-- ── workspace topic: the D2 id-only notices (invites, boards) ─────────
-- {entity, id, op} and NOTHING else — no row, no rev. workspace_invites
-- is notice-only because the table's rows carry email and token
-- (0004:60-70): neither is ever broadcast. boards is the workspace-topic
-- half of the ADR's board+workspace notice, which 0130 did not send yet;
-- insert/update only, the 0130 rule.
create or replace function public.rt_workspace_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entity text;
  v_ws     uuid;
  v_id     uuid;
  v_topic  text;
  v_op     text;
begin
  -- Branch by table BEFORE touching any record field (the 0131 trap).
  if TG_TABLE_NAME = 'boards' then
    v_entity := 'board';
    v_ws     := coalesce(new.workspace_id, old.workspace_id);
    v_id     := coalesce(new.id, old.id);
  else -- workspace_invites
    v_entity := 'workspace_invite';
    v_ws     := coalesce(new.workspace_id, old.workspace_id);
    v_id     := coalesce(new.id, old.id);
  end if;

  v_op := lower(TG_OP);

  -- A dead workspace (a workspace DELETE cascading this row away): skip,
  -- the 0032/0130 pattern.
  if v_ws is null
     or not exists (select 1 from public.workspaces w where w.id = v_ws) then
    return null;
  end if;

  select 'workspace:' || v_ws || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'workspace' and tv.scope_id = v_ws
  ), 1)
  into v_topic;

  begin
    perform realtime.send(
      jsonb_build_object('entity', v_entity, 'id', v_id, 'op', v_op),
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_workspace_notice()
  from public, anon, authenticated;

drop trigger if exists rt_workspace_board_notice on public.boards;
create trigger rt_workspace_board_notice
  after insert or update on public.boards
  for each row execute function public.rt_workspace_notice();

drop trigger if exists rt_workspace_invite_notice on public.workspace_invites;
create trigger rt_workspace_invite_notice
  after insert or update or delete on public.workspace_invites
  for each row execute function public.rt_workspace_notice();

-- ── workspace topic: the profiles fan-out (full row + rev) ────────────
-- ONE event per workspace the person belongs to, each on THAT workspace's
-- topic. The bump trigger (bump_workspace_revision_profiles, name order
-- before this one) has already bumped every workspace's revision; each
-- event reads its workspace's committed value.
create or replace function public.rt_workspace_profile_broadcast()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user  uuid;
  v_row   jsonb;
  v_rev   bigint;
  v_topic text;
  v_op    text;
  v_ws    uuid;
begin
  if TG_OP = 'DELETE' then
    return null; -- the user-delete cascade: see the header
  end if;
  -- Display fields only; a theme/username write is not a workspace event.
  if TG_OP = 'UPDATE'
     and new.display_name is not distinct from old.display_name
     and new.avatar_url    is not distinct from old.avatar_url then
    return null;
  end if;

  v_user := new.id;
  v_op   := lower(TG_OP);
  v_row  := jsonb_build_object(
    'id',           new.id,
    'display_name', new.display_name,
    'avatar_url',   new.avatar_url);

  for v_ws in
    select wm.workspace_id
    from public.workspace_members wm
    where wm.user_id = v_user
  loop
    select wr.revision into v_rev
    from public.workspace_revisions wr
    where wr.workspace_id = v_ws;
    if v_rev is null then
      continue; -- no revision row, no catch-up cursor to serve
    end if;

    select 'workspace:' || v_ws || ':' || coalesce((
      select tv.version from public.realtime_topic_versions tv
      where tv.scope = 'workspace' and tv.scope_id = v_ws
    ), 1)
    into v_topic;

    begin
      perform realtime.send(
        jsonb_build_object('entity', 'profile', 'id', v_user, 'op', v_op,
                           'rev', v_rev, 'row', v_row),
        v_op, v_topic, true);
    exception when others then
      null; -- A3: the write stands even when the send fails
    end;
  end loop;

  return null;
end;
$$;

revoke all on function public.rt_workspace_profile_broadcast()
  from public, anon, authenticated;

drop trigger if exists rt_workspace_profile_broadcast on public.profiles;
create trigger rt_workspace_profile_broadcast
  after insert or update on public.profiles
  for each row execute function public.rt_workspace_profile_broadcast();
