-- 0137: rt v2 — join-table DELETE envelopes carry the old row (card
-- #289's flag-on follow-up: the unassign/untag A5 break).
--
-- 0131 shipped join-table hard deletes as {entity, id, op, rev} — id
-- only, the 0130 lists/cards rule. The rule is wrong for the JOIN
-- tables: the envelope's id is the PK's leading column (card_id), but
-- the fold needs the PAIRING column (card_tags.tag_id /
-- card_assignees.user_id) to place the removal, and a bare card_id
-- cannot. The decoder answered events:[] for every rowless join
-- delete, so on the flag-on surface an unassign or untag never folded
-- — the chip waited for the engine's 20 s poll (r126's unassign
-- journey fails its zero-refetch contract there; card #289's ledger).
--
-- The fix is the envelope, not the decoder: DELETE carries OLD's row,
-- the same pinned column lists as insert/update (replica identity
-- makes OLD's columns available; these tables' PKs cover everything
-- the fold reads). The client folds the delete through the existing
-- card-assignee-set(assigned:false) / card-tag-detach events — O(1),
-- zero reads, exactly like the insert. 0137 is create-or-replace: no
-- trigger re-creation, no table change, no data migration.
--
-- board_revisions and card_counters deletes stay rowless: a
-- board_revisions row never dies while its board lives (the bump
-- trigger refuses), and a card_counters delete is always a card
-- cascade — the card's own delete envelope folds the card away, so a
-- bare id places that removal fine. 0132's workspace-topic deletes
-- (team_members) are the roster surface's contract, not this one.

create or replace function public.rt_board_broadcast_join()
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
  v_card    uuid;
begin
  -- Branch by table BEFORE touching any record field: plpgsql plans the
  -- whole statement, and `new.card_id` on a board_revisions row (or
  -- `new.id` on a composite-PK row) does not exist — the 42703 would
  -- abort the writer, not just the send.
  if TG_TABLE_NAME = 'board_revisions' then
    v_entity := 'revision';
    v_board  := coalesce(new.board_id, old.board_id);
    v_id     := v_board;
  else
    v_entity := case TG_TABLE_NAME
                  when 'card_tags'      then 'card_tag'
                  when 'card_assignees' then 'card_assignee'
                  else 'card_counter'
                end;
    v_card  := coalesce(new.card_id, old.card_id);
    v_board := coalesce(new.board_id, old.board_id,
                        (select c.board_id from public.cards c where c.id = v_card));
    v_id    := v_card; -- composite PK: the envelope's id is card_id
  end if;

  -- A dead board (a board DELETE cascading this row away) has no topic
  -- left: skip, the 0032/0130 pattern.
  if v_board is null
     or not exists (select 1 from public.boards b where b.id = v_board) then
    return null;
  end if;

  -- The committed revision: 0032's bump trigger (board_revisions_*,
  -- name order before this trigger) has already run in this
  -- transaction — read the table, never cache. board_revisions rows
  -- ARE the bump: their own value is the rev.
  if TG_TABLE_NAME = 'board_revisions' then
    v_rev := coalesce(new.revision, old.revision);
  else
    select br.revision into v_rev
    from public.board_revisions br
    where br.board_id = v_board;
  end if;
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
    v_op := 'delete';
    -- 0137: the join tables carry OLD's row — the fold needs the
    -- pairing columns (tag_id / user_id) a bare card_id cannot place.
    -- The column lists are the pinned insert/update sets, read from
    -- OLD (the row as it left). board_revisions/card_counters keep the
    -- bare id: their deletes are a board's death or a card cascade,
    -- both placed by id alone (see the header).
    if TG_TABLE_NAME = 'card_tags' then
      v_row := jsonb_build_object(
        'card_id', old.card_id,
        'tag_id',  old.tag_id,
        'board_id', old.board_id);
    elsif TG_TABLE_NAME = 'card_assignees' then
      v_row := jsonb_build_object(
        'card_id',     old.card_id,
        'user_id',     old.user_id,
        'board_id',    old.board_id,
        'assigned_at', old.assigned_at);
    end if;
  else
    v_op := lower(TG_OP);
    if TG_TABLE_NAME = 'card_tags' then
      v_row := jsonb_build_object(
        'card_id', new.card_id,
        'tag_id',  new.tag_id,
        'board_id', new.board_id);
    elsif TG_TABLE_NAME = 'card_assignees' then
      v_row := jsonb_build_object(
        'card_id',     new.card_id,
        'user_id',     new.user_id,
        'board_id',    new.board_id,
        'assigned_at', new.assigned_at);
    elsif TG_TABLE_NAME = 'card_counters' then
      v_row := jsonb_build_object(
        'card_id',         new.card_id,
        'board_id',        new.board_id,
        'comment_count',   new.comment_count,
        'last_comment_at', new.last_comment_at);
    else -- board_revisions
      v_row := jsonb_build_object(
        'board_id', new.board_id,
        'revision', new.revision);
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

revoke all on function public.rt_board_broadcast_join()
  from public, anon, authenticated;
