-- 0130: rt v2 — board broadcast triggers and the change-log replay source
-- (card #285, PR a of 3: lists, cards, boards. ADR-0030 payload table,
-- envelope section, D4; RFC § Typed event envelope / § Triggers).
--
-- Every board-scoped write to lists, cards or boards now emits ONE typed
-- envelope on `board:<boardId>:<currentVersion>` — the version read the
-- way 0128's gate reads it (coalesce(missing, 1)) — and every send is
-- marked PRIVATE (`realtime.send(payload, op, topic, true)`): RT02's
-- public-join probe (PR #333) showed delivery routing follows the row's
-- private column, so without the flag a PUBLIC join on the topic name
-- would receive the events. The flag is on every send in this migration.
--
-- Payloads follow the ADR's table, column by column, read from the live
-- schema (information_schema, checked 2026-12-05):
--   * lists  — full row: id, board_id, name, position, description,
--     client_op, created_at. Matches the ADR exactly; deleted_at and
--     deleted_by (0115) are never broadcast. A soft delete (the 0115
--     mark: deleted_at gains a value on a live row) ships as
--     op='delete' with NO row; a hard delete (the purge paths) the
--     same.
--   * cards  — full row: id, board_id, list_id, number, title,
--     description, position, resolved_at, resolved_by, created_by,
--     client_op, created_at, updated_at — PLUS `priority` (0017), which
--     the ADR's column list omits. Schema wins (the ADR's own rule:
--     "read from the cited migration"); priority is member-visible, is
--     in the SELECT policy, and carries no secret. DISCREPANCY recorded
--     on the card and in the PR. Hard delete only (purge cascade); the
--     DELETE event carries the last-known id.
--   * boards — NOTICE only: {entity, id, op}, no row, no other keys.
--     The client re-reads the row RLS-scoped (A5's documented
--     id-only-notice exception). Fires on insert/update only — a board
--     DELETE cascades board_revisions away and no client can serve a
--     deleted board (the 0032 pattern). Note: the ADR's payload-table
--     note says "rev on every board-topic event"; the card pins the
--     notice's key set to exactly {entity, id, op}, and the card wins —
--     flagged in the PR for the maintainer's yes.
--
-- Ordering: the envelope's rev must equal the COMMITTED board_revisions
-- value. Postgres fires same-event row triggers in alphabetical order
-- by name, and every bump trigger 0032 created is named
-- `board_revisions_*` — 'b' sorts before 'rt_…', so the bump has
-- always landed before this migration's triggers run. The functions do
-- not trust that alone: they READ board_revisions at fire time (never
-- cache the revision in TG arguments), so rev is whatever the bump
-- committed one name-order earlier. cards also has a BEFORE bump
-- (0014's assign_card_number) — BEFORE triggers all run before AFTER
-- row triggers, so the broadcast row already carries its number.
--
-- Cascades: a board DELETE cascades lists/cards — the child triggers
-- fire after the board row is gone, and (the 0032 pattern) a dead board
-- is skipped rather than raised at: no version row is ever created for
-- a topic that no longer exists, and no one is subscribed. A live-board
-- hard delete (the purge paths) emits one delete event per card row.
--
-- A3: every realtime.send is exception-guarded — a failed send never
-- fails the write; the revision poll heals the missed event.
--
-- D4 (replay source): NO second log is built. The events table (0075)
-- is the board change log; the rt_board_change_log view below is a
-- bounded-read projection over it exposing what card #280's
-- changesSinceBoard(boardId, rev) needs: (board_id, monotonic
-- change_id, entity, id, op). The view is security_invoker, so the
-- events_select policy scopes every read to boards the caller can
-- access. The kind→op mapping is explicit over the kind vocabulary the
-- writers use today ('created', 'list.created' → insert;
-- 'list.deleted' → delete; everything else → update — a conservative
-- answer: a re-read of an unchanged row heals, a wrong 'unchanged'
-- would not). Known coverage gaps are recorded on the card, not
-- papered over here (see the PR): the writers' log_event calls do not
-- fire for list rename/description updates (0076:952-1002) and purge
-- cascades log nothing, so a change-log read can under-report; the
-- client's rev check still sees the bump and can resnapshot.

-- ── lists and cards: the full-row envelope ─────────────────────────────
-- One function, two tables (TG_TABLE_NAME switches). The column lists
-- are explicit and pinned — NEVER to_jsonb(NEW) wholesale (A2): a
-- column a later migration adds must be reviewed into this list, and
-- the pgTAP suite asserts the emitted key set so it cannot leak
-- silently.
create or replace function public.rt_board_broadcast_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board   uuid;
  v_rev     bigint;
  v_topic   text;
  v_op      text;
  v_entity  text;
  v_id      uuid;
  v_row     jsonb;
begin
  v_board  := coalesce(new.board_id, old.board_id);
  v_entity := case TG_TABLE_NAME when 'lists' then 'list' else 'card' end;
  v_id     := coalesce(new.id, old.id);

  -- A dead board (a board DELETE cascading this row away) has no topic
  -- left: skip, the 0032 pattern.
  if v_board is null
     or not exists (select 1 from public.boards b where b.id = v_board) then
    return null;
  end if;

  -- The committed revision: the 0032 bump trigger (board_revisions_*,
  -- name order before this trigger) has already run in this
  -- transaction — read the table, never cache.
  select br.revision into v_rev
  from public.board_revisions br
  where br.board_id = v_board;
  if v_rev is null then
    return null; -- no revision row, no catch-up cursor to serve
  end if;

  -- The live topic: 0128's coalesce-1 read, inline (the trigger
  -- functions are trigger-only and revoke EXECUTE; the helper shape
  -- would deny a caller before the send ever runs).
  select 'board:' || v_board || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'board' and tv.scope_id = v_board
  ), 1)
  into v_topic;

  case TG_TABLE_NAME
    when 'lists' then
      if TG_OP = 'DELETE' then
        v_op := 'delete'; -- hard delete (purge): id only
      elsif new.deleted_at is not null and old.deleted_at is null then
        v_op := 'delete'; -- the 0115 soft delete: the mark, no row
      elsif new.deleted_at is not null then
        return null; -- a frozen row touched (the 0011 audit nulling): silent
      else
        v_op := lower(TG_OP);
        v_row := jsonb_build_object(
          'id',          new.id,
          'board_id',    new.board_id,
          'name',        new.name,
          'position',    new.position,
          'description', new.description,
          'client_op',   new.client_op,
          'created_at',  new.created_at
        );
      end if;
    when 'cards' then
      if TG_OP = 'DELETE' then
        v_op := 'delete'; -- hard delete only (purge cascade): id only
      else
        v_op := lower(TG_OP);
        v_row := jsonb_build_object(
          'id',          new.id,
          'board_id',    new.board_id,
          'list_id',     new.list_id,
          'number',      new.number,
          'title',       new.title,
          'description', new.description,
          'position',    new.position,
          'priority',    new.priority,
          'resolved_at', new.resolved_at,
          'resolved_by', new.resolved_by,
          'created_by',  new.created_by,
          'client_op',   new.client_op,
          'created_at',  new.created_at,
          'updated_at',  new.updated_at
        );
      end if;
  end case;

  if v_op is null then
    return null;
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

revoke all on function public.rt_board_broadcast_row()
  from public, anon, authenticated;

-- lists: insert, update (the 0115 mark and live-row edits), hard delete.
drop trigger if exists rt_broadcast_lists on public.lists;
create trigger rt_broadcast_lists
  after insert or update or delete on public.lists
  for each row execute function public.rt_board_broadcast_row();

-- cards: insert, update, hard delete (the purge cascade).
drop trigger if exists rt_broadcast_cards on public.cards;
create trigger rt_broadcast_cards
  after insert or update or delete on public.cards
  for each row execute function public.rt_board_broadcast_row();

-- ── boards: the id-only notice (D2) ────────────────────────────────────
-- {entity, id, op} and NOTHING else: no row, no rev (the card pins the
-- key set; see the header note). The client re-reads the row
-- RLS-scoped — the one documented exception to the no-refetch rule
-- (A5). Insert and update only, the 0032 shape: a board DELETE takes
-- the revision row and every subscriber's reason to care with it.
create or replace function public.rt_board_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_topic text;
begin
  -- The live topic: 0128's coalesce-1 read, inline (trigger-only, like
  -- the row broadcast above).
  select 'board:' || new.id || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'board' and tv.scope_id = new.id
  ), 1)
  into v_topic;

  begin
    perform realtime.send(
      jsonb_build_object(
        'entity', 'board',
        'id',     coalesce(new.id, old.id),
        'op',     lower(TG_OP)
      ),
      lower(TG_OP), v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;
  return null;
end;
$$;

revoke all on function public.rt_board_notice() from public, anon, authenticated;

drop trigger if exists rt_board_notice on public.boards;
create trigger rt_board_notice
  after insert or update on public.boards
  for each row execute function public.rt_board_notice();

-- ── D4: the change-log replay source (a view, NOT a second log) ────────
-- A bounded-read projection over the events table (0075) for card
-- #280's changesSinceBoard(boardId, rev): the monotonic events.id is
-- the cursor, entity_type/entity_id name the changed row, and op is
-- derived from the kind vocabulary the writers use today (see the
-- header). security_invoker: the events_select policy scopes every
-- read — the view can never widen what RLS admits (A2).
create or replace view public.rt_board_change_log
with (security_invoker = true) as
select
  e.board_id,
  e.id as change_id,
  e.entity_type as entity,
  e.entity_id as id,
  case
    when e.kind in ('created', 'list.created', 'board.created', 'comment.created')
      then 'insert'
    when e.kind in ('list.deleted') then 'delete'
    else 'update'
  end as op,
  e.kind,
  e.created_at
from public.events e;

revoke all on public.rt_board_change_log from anon;
grant select on public.rt_board_change_log to authenticated, service_role;

comment on view public.rt_board_change_log is
  'D4 replay source (card #285): the events table (0075) projected to (board_id, monotonic change_id, entity, id, op) for changesSinceBoard — no second log; security_invoker so events RLS scopes every read';
