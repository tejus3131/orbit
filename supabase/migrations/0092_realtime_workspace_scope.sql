-- 0092: workspace scope columns + replica identity for filtered realtime
-- (card #126).
--
-- Every postgres_changes binding must carry a server-side filter (L1
-- rule 3 — docs/architecture/layers/l1-transport.md). The dashboard,
-- workspace and board producers bind six tables that have no column a
-- viewer's scope can filter on: team_members (scoped by its team's
-- workspace), board_access / board_team_access / board_messages (by
-- their board's workspace) and card_comments (by its card's board's
-- workspace). Until now those bindings ran unfiltered, so every change
-- anywhere was RLS-checked against every connected viewer — the
-- biggest server-side cost on the free tier (audit A-32).
--
-- This migration adds the denormalized `workspace_id` to those five
-- tables (filled by a BEFORE INSERT trigger from the parent; the
-- parents' workspace is immutable, so INSERT-time is the whole story)
-- and sets REPLICA IDENTITY FULL on the tables whose DELETE events must
-- still evaluate a non-key filter:
--
--   boards, teams, team_members, board_access, board_team_access,
--   board_messages
--
-- At DEFAULT identity a DELETE's old record carries only the primary
-- key, so a filter on `workspace_id` cannot evaluate and Realtime
-- drops the event — the exact #232 bug class (0091 pinned
-- notifications for the same reason). With FULL, the whole old row
-- ships, the filter evaluates, and revokes (board_access /
-- board_team_access / team_members DELETEs) and chat deletions reach
-- exactly the workspace's viewers. card_comments stays DEFAULT: its
-- only DELETEs are purge cascades behind cards (comment removal is a
-- soft `deleted_at` UPDATE, which always carries the new row), so the
-- wider DELETE payload buys nothing there.
--
-- The columns carry no FK on purpose: the parents' own FK cascades
-- already own these rows' lifetime, and the column exists for realtime
-- filters, not integrity. Rows on boards without a workspace (legacy
-- pre-workspace data; boards_insert_member has required a workspace
-- since 0004) keep a NULL scope — an `in.(…)` filter never matches
-- NULL, which is the documented, bounded gap for those rows.

-- ── scope columns ────────────────────────────────────────────────────────
alter table public.team_members      add column workspace_id uuid;
alter table public.board_access      add column workspace_id uuid;
alter table public.board_team_access add column workspace_id uuid;
alter table public.board_messages    add column workspace_id uuid;
alter table public.card_comments     add column workspace_id uuid;

-- Backfill from the parents (idempotent; the triggers below keep new
-- rows current from here on).
update public.team_members tm
   set workspace_id = t.workspace_id
  from public.teams t
 where t.id = tm.team_id and tm.workspace_id is null;

update public.board_access ba
   set workspace_id = b.workspace_id
  from public.boards b
 where b.id = ba.board_id and ba.workspace_id is null;

update public.board_team_access bta
   set workspace_id = b.workspace_id
  from public.boards b
 where b.id = bta.board_id and bta.workspace_id is null;

update public.board_messages m
   set workspace_id = b.workspace_id
  from public.boards b
 where b.id = m.board_id and m.workspace_id is null;

update public.card_comments c
   set workspace_id = b.workspace_id
  from public.cards k
  join public.boards b on b.id = k.board_id
 where k.id = c.card_id and c.workspace_id is null;

-- ── INSERT-time denormalization ─────────────────────────────────────────
-- SECURITY DEFINER (the repo convention for trigger-maintained data —
-- see card_counters_maintain, 0074): the inserting role can always see
-- the parent row their own RLS allowed them to reference, but the
-- lookup itself must not depend on the inserter's read grants.

create or replace function public.set_team_members_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.workspace_id := (select t.workspace_id from public.teams t where t.id = new.team_id);
  return new;
end;
$$;

create trigger team_members_workspace
  before insert on public.team_members
  for each row execute function public.set_team_members_workspace();

create or replace function public.set_board_access_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.workspace_id := (select b.workspace_id from public.boards b where b.id = new.board_id);
  return new;
end;
$$;

create trigger board_access_workspace
  before insert on public.board_access
  for each row execute function public.set_board_access_workspace();

create or replace function public.set_board_team_access_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.workspace_id := (select b.workspace_id from public.boards b where b.id = new.board_id);
  return new;
end;
$$;

create trigger board_team_access_workspace
  before insert on public.board_team_access
  for each row execute function public.set_board_team_access_workspace();

create or replace function public.set_board_messages_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.workspace_id := (select b.workspace_id from public.boards b where b.id = new.board_id);
  return new;
end;
$$;

create trigger board_messages_workspace
  before insert on public.board_messages
  for each row execute function public.set_board_messages_workspace();

create or replace function public.set_card_comments_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.workspace_id := (
    select b.workspace_id
    from public.cards k
    join public.boards b on b.id = k.board_id
    where k.id = new.card_id
  );
  return new;
end;
$$;

create trigger card_comments_workspace
  before insert on public.card_comments
  for each row execute function public.set_card_comments_workspace();

-- ── replica identity: DELETEs must evaluate the workspace filter ─────────
alter table public.boards             replica identity full;
alter table public.teams              replica identity full;
alter table public.team_members       replica identity full;
alter table public.board_access       replica identity full;
alter table public.board_team_access  replica identity full;
alter table public.board_messages     replica identity full;
