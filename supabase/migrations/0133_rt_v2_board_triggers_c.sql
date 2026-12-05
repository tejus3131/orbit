-- 0133: rt v2 — board broadcast triggers c: comments, chat, events
-- (card #285, PR c of 3 — the LAST board-topic migration. ADR-0030's
-- payload table; 0130/0131 are the templates — the same coalesce-1
-- topic read, the same exception-guarded private=true realtime.send,
-- the same pinned key sets, the same dead-board skip, the same live
-- revision read at fire time.)
--
-- Every write to the tables below now emits ONE typed envelope per row
-- on `board:<boardId>:<currentVersion>` (the 0128 coalesce-1 read):
--
--   board topic (full row + rev):
--     * card_comments  — entity card_comment,   row {id, card_id,
--                        board_id, workspace_id, user_id, body, seq,
--                        client_op, agent, edited_at, created_at}
--     * board_messages — entity board_message,  row {id, board_id,
--                        workspace_id, user_id, body, seq, client_op,
--                        agent, edited_at, created_at}
--     * events         — entity event,          row {id, actor_id,
--                        kind, entity_type, entity_id, board_id,
--                        card_id, tag_ids, detail, agent, created_at}
--                        — INSERT only (ADR: append-only log, D4's
--                        replay source). `detail` rides whole: the
--                        events_select policy (0075:45) admits the
--                        FULL row — detail included — to every board
--                        reader (user_board_access is not null), so
--                        the payload is exactly as wide as the SELECT
--                        policy (A2). The ADR's column list omits the
--                        table's workspace_id column; the narrower
--                        ADR pin wins and workspace_id stays off the
--                        wire.
--
-- Soft deletes: the 0057 tombstone flip (delete_comment /
-- delete_board_message set deleted_at) ships as op='delete' with NO
-- row — the ADR's rule; the tombstone columns (deleted_at, deleted_by,
-- deleted_as, deleted_as_team_id) are NEVER broadcast. A tombstone
-- touched again (a second stamp on an already-deleted row) is silent.
-- Hard deletes (cascade purges) ship op='delete' with no row, the
-- 0130 lists/cards rule.
--
-- events has NO soft delete and NO delete path except the board
-- cascade — the trigger is AFTER INSERT only, per the ADR's
-- "full row, INSERT only" assignment.
--
-- Ordering: the envelope's rev must equal the COMMITTED
-- board_revisions value. The 0032 bump triggers are named
-- board_revisions_* — 'b' sorts before 'rt_…' — so the bump has
-- landed before these triggers run (card_comments and board_messages
-- both carry a bump trigger; events does NOT bump the revision — the
-- envelope reads whatever revision is committed at fire time, the
-- 0130 read-the-table rule, never cached).
--
-- The 42703 trap (docs/guides/add-a-realtime-event.md): the three
-- tables share NO column shape (events' id is bigint identity and it
-- has no seq/client_op; the comment tables differ in card_id), so
-- each table gets its OWN function — every `new.<col>` reference is
-- compile-safe against its own rowtype, and no TG_TABLE_NAME branch
-- can plan a column that does not exist.
--
-- Notifications: the ADR's payload table assigns `notifications` to
-- the USER topic (id-only notice, D2) — RT06's scope, NOT this PR.
-- Nothing here touches notifications.
--
-- Cascades: a card/board/workspace DELETE cascades comments, messages
-- and events away — the child triggers fire after the parent row is
-- gone, and a row whose board can no longer be resolved is SKIPPED,
-- the 0032/0130/0131 pattern (no raise, no events on a topic nobody
-- serves). A live-board cascade emits one delete per comment/message
-- row. events has no delete trigger: their cascade is silent by
-- design (the ADR's INSERT-only assignment).
--
-- A2: payloads are explicit column lists read from the live schema
-- (information_schema, checked 2026-12-05) — NEVER to_jsonb(NEW)
-- wholesale; no token or email column exists on any of these tables,
-- and the pgTAP suite asserts every emitted key set so a later column
-- cannot leak silently.
--
-- A3: every realtime.send is exception-guarded — a failed send never
-- fails the write. Every send is private=true (PR #333's finding:
-- delivery routing follows the row's private column).

-- ── card_comments: the full-row envelope ───────────────────────────────
create or replace function public.rt_board_broadcast_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board  uuid;
  v_rev    bigint;
  v_topic  text;
  v_op     text;
  v_row    jsonb;
begin
  v_board := coalesce(new.board_id, old.board_id);

  -- A dead board (a board DELETE cascading this row away) has no topic
  -- left: skip, the 0032/0130 pattern.
  if v_board is null
     or not exists (select 1 from public.boards b where b.id = v_board) then
    return null;
  end if;

  -- The committed revision: 0032's board_revisions_card_comments bump
  -- (name order before this trigger) has already run in this
  -- transaction — read the table, never cache.
  select br.revision into v_rev
  from public.board_revisions br
  where br.board_id = v_board;
  if v_rev is null then
    return null; -- no revision row, no catch-up cursor to serve
  end if;

  -- The live topic: 0128's coalesce-1 read, inline (the trigger
  -- functions are trigger-only and revoke EXECUTE).
  select 'board:' || v_board || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'board' and tv.scope_id = v_board
  ), 1)
  into v_topic;

  if TG_OP = 'DELETE' then
    v_op := 'delete'; -- hard delete (cascade): id only, no row
  elsif new.deleted_at is not null and old.deleted_at is null then
    v_op := 'delete'; -- the 0057 tombstone flip: the mark, no row
  elsif new.deleted_at is not null then
    return null; -- a frozen tombstone touched: silent
  else
    v_op := lower(TG_OP);
    v_row := jsonb_build_object(
      'id',           new.id,
      'card_id',      new.card_id,
      'board_id',     new.board_id,
      'workspace_id', new.workspace_id,
      'user_id',      new.user_id,
      'body',         new.body,
      'seq',          new.seq,
      'client_op',    new.client_op,
      'agent',        new.agent,
      'edited_at',    new.edited_at,
      'created_at',   new.created_at
    );
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'card_comment',
                         'id', coalesce(new.id, old.id),
                         'op', v_op, 'rev', v_rev)
        || case when v_row is null then '{}'::jsonb
                else jsonb_build_object('row', v_row) end,
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_board_broadcast_comment()
  from public, anon, authenticated;

drop trigger if exists rt_broadcast_card_comments on public.card_comments;
create trigger rt_broadcast_card_comments
  after insert or update or delete on public.card_comments
  for each row execute function public.rt_board_broadcast_comment();

-- ── board_messages: the full-row envelope (chat) ───────────────────────
create or replace function public.rt_board_broadcast_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board  uuid;
  v_rev    bigint;
  v_topic  text;
  v_op     text;
  v_row    jsonb;
begin
  v_board := coalesce(new.board_id, old.board_id);

  if v_board is null
     or not exists (select 1 from public.boards b where b.id = v_board) then
    return null;
  end if;

  select br.revision into v_rev
  from public.board_revisions br
  where br.board_id = v_board;
  if v_rev is null then
    return null;
  end if;

  select 'board:' || v_board || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'board' and tv.scope_id = v_board
  ), 1)
  into v_topic;

  if TG_OP = 'DELETE' then
    v_op := 'delete'; -- hard delete (cascade): id only, no row
  elsif new.deleted_at is not null and old.deleted_at is null then
    v_op := 'delete'; -- the 0057 tombstone flip: the mark, no row
  elsif new.deleted_at is not null then
    return null; -- a frozen tombstone touched: silent
  else
    v_op := lower(TG_OP);
    v_row := jsonb_build_object(
      'id',           new.id,
      'board_id',     new.board_id,
      'workspace_id', new.workspace_id,
      'user_id',      new.user_id,
      'body',         new.body,
      'seq',          new.seq,
      'client_op',    new.client_op,
      'agent',        new.agent,
      'edited_at',    new.edited_at,
      'created_at',   new.created_at
    );
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'board_message',
                         'id', coalesce(new.id, old.id),
                         'op', v_op, 'rev', v_rev)
        || case when v_row is null then '{}'::jsonb
                else jsonb_build_object('row', v_row) end,
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_board_broadcast_message()
  from public, anon, authenticated;

drop trigger if exists rt_broadcast_board_messages on public.board_messages;
create trigger rt_broadcast_board_messages
  after insert or update or delete on public.board_messages
  for each row execute function public.rt_board_broadcast_message();

-- ── events: the full-row envelope (the change log itself) ──────────────
-- INSERT only, per the ADR (append-only; D4's replay source). The id is
-- the bigint identity — the monotonic cursor the timelines and the
-- capsule page with. detail rides whole: the events_select policy
-- (0075:45) admits the full row to every board reader, so the payload
-- is never wider than the SELECT policy (A2). events does not bump the
-- revision — the envelope reads the committed value at fire time.
create or replace function public.rt_board_broadcast_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board  uuid;
  v_rev    bigint;
  v_topic  text;
begin
  v_board := new.board_id;

  if v_board is null
     or not exists (select 1 from public.boards b where b.id = v_board) then
    return null;
  end if;

  select br.revision into v_rev
  from public.board_revisions br
  where br.board_id = v_board;
  if v_rev is null then
    return null;
  end if;

  select 'board:' || v_board || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'board' and tv.scope_id = v_board
  ), 1)
  into v_topic;

  begin
    perform realtime.send(
      jsonb_build_object(
        'entity', 'event',
        'id',     new.id,
        'op',     'insert',
        'rev',    v_rev,
        'row', jsonb_build_object(
          'id',          new.id,
          'actor_id',    new.actor_id,
          'kind',        new.kind,
          'entity_type', new.entity_type,
          'entity_id',   new.entity_id,
          'board_id',    new.board_id,
          'card_id',     new.card_id,
          'tag_ids',     new.tag_ids,
          'detail',      new.detail,
          'agent',       new.agent,
          'created_at',  new.created_at
        )),
      'insert', v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_board_broadcast_event()
  from public, anon, authenticated;

drop trigger if exists rt_broadcast_events on public.events;
create trigger rt_broadcast_events
  after insert on public.events
  for each row execute function public.rt_board_broadcast_event();
