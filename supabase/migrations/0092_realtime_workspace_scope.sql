-- 0092: workspace + board scope columns, parent-scope immutability and
-- replica identity for filtered realtime (card #126).
--
-- Every postgres_changes binding must carry a server-side filter (L1
-- rule 3 — docs/architecture/layers/l1-transport.md). The dashboard,
-- workspace, board and tag producers bound nine tables that had no
-- column a viewer's scope can filter on:
--
--   workspace-shaped (the workspace the row's parent belongs to):
--     team_members, board_access, board_team_access, board_messages,
--     card_comments
--   board-shaped (the board the row's card belongs to — the board
--   topic's card-side join rows):
--     card_assignees, card_tags, card_comments, card_counters
--
-- Until now those bindings ran unfiltered, so every change anywhere was
-- RLS-checked against every connected viewer — the biggest server-side
-- cost on the free tier (audit A-32).
--
-- The columns are trigger-maintained, and the maintenance is the whole
-- integrity story:
--
--   * BEFORE INSERT OR UPDATE recompute from the parent. An INSERT
--     never sets the column (app and MCP paths don't know it exists),
--     and an UPDATE that tries to point the row at another scope — or
--     null it — is recomputed right back: the column can never disagree
--     with its parent, whatever a writer sends.
--   * the parent's own scope key is immutable once set (boards'
--     workspace_id, teams' workspace_id, cards' board_id). Nothing in
--     the app or the MCP surface moves a board between workspaces or a
--     card between boards, and a move would strand every child row's
--     denormalized scope until its next touch — the guard turns
--     "should not happen" into "cannot happen". A future move feature
--     must ship its own child propagation, not lean on this column.
--
-- REPLICA IDENTITY FULL lands on the tables whose DELETE events must
-- still evaluate a NON-key filter. At DEFAULT identity a DELETE's old
-- record carries only the primary key, so the filter cannot evaluate
-- and Realtime drops the event — the exact #232 bug class (0091 pinned
-- notifications for the same reason). With FULL the whole old row
-- ships, the filter evaluates, and revokes, roster and team changes,
-- chat deletions, unassignments and untags reach exactly the scoped
-- viewers:
--
--   boards, teams, team_members, board_access, board_team_access,
--   board_messages (workspace filters), card_assignees, card_tags
--   (board filters)
--
-- card_comments and card_counters stay DEFAULT: their only DELETEs are
-- purge cascades behind cards (comment removal is a soft `deleted_at`
-- UPDATE, which always carries the new row), and the cards binding —
-- FULL since 0001 — carries the card's own DELETE to the same viewers,
-- so a redundant join-row event would buy nothing.
--
-- The columns carry no FK on purpose: the parents' own FK cascades
-- already own these rows' lifetime, and the column exists for realtime
-- filters, not integrity. Rows on boards without a workspace (legacy
-- pre-workspace data; boards_insert_member has required a workspace
-- since 0004) keep a NULL scope — an `in.(…)` filter never matches
-- NULL, which is the documented, bounded gap for those rows.
--
-- Deploy note: the backfills are plain UPDATEs, so they fire the
-- revision-bump and realtime row events once, at migration time. The
-- already-deployed (unfiltered) clients receive the burst coalesced
-- into a single re-snapshot by the producers' 120ms debounce; the
-- scoped clients (this card's client half) deploy only after the
-- migration and filter other viewers' backfill rows out. The one-time
-- revision bump per affected board is the durable record of the
-- deploy, not a regression.

-- ── scope columns ────────────────────────────────────────────────────────
alter table public.team_members      add column workspace_id uuid;
alter table public.board_access      add column workspace_id uuid;
alter table public.board_team_access add column workspace_id uuid;
alter table public.board_messages    add column workspace_id uuid;
alter table public.card_comments     add column workspace_id uuid;
alter table public.card_assignees    add column board_id uuid;
alter table public.card_tags         add column board_id uuid;
alter table public.card_comments     add column board_id uuid;
alter table public.card_counters     add column board_id uuid;

-- Backfill from the parents (idempotent; the triggers below keep rows
-- current from here on). These UPDATEs run against every pre-0092 row
-- exactly once, at deploy time.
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

update public.card_assignees ca
   set board_id = k.board_id
  from public.cards k
 where k.id = ca.card_id and ca.board_id is null;

update public.card_tags ct
   set board_id = k.board_id
  from public.cards k
 where k.id = ct.card_id and ct.board_id is null;

update public.card_comments c
   set board_id = k.board_id
  from public.cards k
 where k.id = c.card_id and c.board_id is null;

update public.card_counters cc
   set board_id = k.board_id
  from public.cards k
 where k.id = cc.card_id and cc.board_id is null;

-- ── INSERT/UPDATE-time denormalization ───────────────────────────────────
-- SECURITY DEFINER (the repo convention for trigger-maintained data —
-- see card_counters_maintain, 0074): the writing role can always see
-- the parent row their own RLS allowed them to reference, but the
-- lookup itself must not depend on the writer's read grants. The
-- triggers fire on UPDATE too: a row's scope is recomputed from its
-- parent on every write, so no writer — author, admin, or a future
-- client — can point it somewhere else.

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
  before insert or update on public.team_members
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
  before insert or update on public.board_access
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
  before insert or update on public.board_team_access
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
  before insert or update on public.board_messages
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
  before insert or update on public.card_comments
  for each row execute function public.set_card_comments_workspace();

-- The board-shaped column is identical for all four card-side tables
-- (the card's board, straight from the cards row), so one function
-- serves all four triggers.
create or replace function public.set_card_side_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.board_id := (select k.board_id from public.cards k where k.id = new.card_id);
  return new;
end;
$$;

create trigger card_assignees_board
  before insert or update on public.card_assignees
  for each row execute function public.set_card_side_board();

create trigger card_tags_board
  before insert or update on public.card_tags
  for each row execute function public.set_card_side_board();

create trigger card_comments_board
  before insert or update on public.card_comments
  for each row execute function public.set_card_side_board();

create trigger card_counters_board
  before insert or update on public.card_counters
  for each row execute function public.set_card_side_board();

-- ── the parents' scope keys are immutable once set ───────────────────────
-- boards.workspace_id and teams.workspace_id may still be written when
-- NULL (the pre-0004 legacy backfill shape); once set they cannot move.
-- The functions compare NEW against OLD only, so no definer/search_path
-- setup applies.
create or replace function public.guard_workspace_immutable()
returns trigger
language plpgsql
as $$
begin
  if old.workspace_id is not null and new.workspace_id is distinct from old.workspace_id then
    raise exception '%.workspace_id is immutable once set — a move would strand every child row''s denormalized scope (card #126)', tg_table_name;
  end if;
  return new;
end;
$$;

create trigger boards_workspace_guard
  before update on public.boards
  for each row execute function public.guard_workspace_immutable();

create trigger teams_workspace_guard
  before update on public.teams
  for each row execute function public.guard_workspace_immutable();

create or replace function public.guard_cards_board_immutable()
returns trigger
language plpgsql
as $$
begin
  if old.board_id is not null and new.board_id is distinct from old.board_id then
    raise exception 'cards.board_id is immutable once set — a move would strand every child row''s denormalized scope (card #126)';
  end if;
  return new;
end;
$$;

create trigger cards_board_guard
  before update on public.cards
  for each row execute function public.guard_cards_board_immutable();

-- ── replica identity: DELETEs must evaluate the non-key filters ──────────
alter table public.boards             replica identity full;
alter table public.teams              replica identity full;
alter table public.team_members       replica identity full;
alter table public.board_access       replica identity full;
alter table public.board_team_access  replica identity full;
alter table public.board_messages     replica identity full;
alter table public.card_assignees     replica identity full;
alter table public.card_tags          replica identity full;
