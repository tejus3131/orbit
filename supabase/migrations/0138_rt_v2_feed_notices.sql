-- 0138: rt v2 — the D6 feed-changed notice from the tag feed's own
-- surfaces (card #293. ADR-0030 D6; 0132's tags emission is the
-- template).
--
-- 0132 emitted the id-less feed-changed notice from the TAGS trigger
-- only, but the v1 tag-feed channel it replaces
-- (src/components/tags/tag-feed.ts, D6) watched THREE more surfaces:
-- board_messages (chat), card_comments, and card_tags (attach/detach).
-- Until those writes ping the workspace topic, a flag-on tag page's
-- capsule goes stale on every chat message, comment and tag
-- attach/detach — the old channel's events, half-carried. This
-- migration completes D6: every write on the v1 channel's binding set
-- now ALSO emits ONE id-less notice {entity: 'feed', op} on the
-- workspace topic, where the tag page's debounced window re-read
-- answers it. No feed content ever rides the topic.
--
-- One function, three tables (the 0131 TG_TABLE_NAME pattern; the
-- tables differ only in how their workspace resolves):
--   * board_messages, card_comments — board_id NOT NULL on both; the
--     workspace comes from the board (the 0095 denormalized column is
--     read only as a shortcut, never trusted alone).
--   * card_tags — board_id (0095) may be absent on legacy rows; the
--     card's board resolves it.
--
-- Key set: the trigger sends EXACTLY {entity, op} — the feed notice is
-- id-less (RT05: realtime.send injects its own transport message uuid
-- into the stored envelope, so what clients see is {entity, id, op} with
-- a uuid that is NEVER an entity id; suite 40 pinned this for 0132's
-- tags emission). No row, no rev. The client decoder's id-optional feed
-- rule (ADR-0030's envelope amendment) is what this rides.
--
-- A2: the payload names no column of any row — id-less by design, so
-- nothing can leak. A3: the send is exception-guarded — the write
-- stands even when the send fails. A4: nothing here bumps any version
-- — the feed notice is not an access change; the workspace-topic
-- rotation bumps belong to 0129/0132. No revision bump either: the
-- notice carries no rev, so there is no cursor to serve (the same
-- shape as 0132's tags feed notice; a tag row event in the same
-- transaction still carries the bumped rev).

create or replace function public.rt_workspace_feed_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board uuid;
  v_ws    uuid;
  v_topic text;
  v_op    text;
begin
  v_op := lower(TG_OP);

  -- The board each table resolves through (card_tags may lack the 0095
  -- board_id on legacy rows — the card's own board answers).
  if TG_TABLE_NAME = 'card_tags' then
    v_board := coalesce(new.board_id, old.board_id);
    if v_board is null then
      select c.board_id into v_board
      from public.cards c
      where c.id = coalesce(new.card_id, old.card_id);
    end if;
  else
    v_board := coalesce(new.board_id, old.board_id);
  end if;

  if v_board is null then
    return null;
  end if;

  -- The workspace the board lives in; a dead workspace has no topic
  -- left (the 0132 skip shape). A board outside any workspace cannot
  -- ping one.
  select b.workspace_id into v_ws
  from public.boards b
  where b.id = v_board;

  if v_ws is null
     or not exists (select 1 from public.workspaces w where w.id = v_ws) then
    return null;
  end if;

  -- The live topic: 0128's coalesce-1 read, inline (0132's shape).
  select 'workspace:' || v_ws || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'workspace' and tv.scope_id = v_ws
  ), 1)
  into v_topic;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'feed', 'op', v_op),
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_workspace_feed_notice()
  from public, anon, authenticated;

drop trigger if exists rt_workspace_feed_board_messages on public.board_messages;
create trigger rt_workspace_feed_board_messages
  after insert or update or delete on public.board_messages
  for each row execute function public.rt_workspace_feed_notice();

drop trigger if exists rt_workspace_feed_card_comments on public.card_comments;
create trigger rt_workspace_feed_card_comments
  after insert or update or delete on public.card_comments
  for each row execute function public.rt_workspace_feed_notice();

drop trigger if exists rt_workspace_feed_card_tags on public.card_tags;
create trigger rt_workspace_feed_card_tags
  after insert or update or delete on public.card_tags
  for each row execute function public.rt_workspace_feed_notice();
