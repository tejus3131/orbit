-- 0131: rt v2 — board broadcast triggers b: join tables and counters
-- (card #285, PR b of 3. ADR-0030 payload table + D2; 0130 is the
-- template — the same coalesce-1 topic read, the same exception-guarded
-- private=true realtime.send, the same pinned key sets.)
--
-- Every write to the tables below now emits ONE typed envelope per row,
-- on the topic ADR-0030's payload table assigns:
--
--   board topic (full row + rev):
--     * card_tags       — entity card_tag,    row {card_id, tag_id, board_id}
--     * card_assignees  — entity card_assignee, row {card_id, user_id, board_id, assigned_at}
--     * card_counters   — entity card_counter,  row {card_id, board_id, comment_count, last_comment_at}
--     * board_revisions — entity revision,      row {board_id, revision} (the bump itself;
--                         0032's board_revisions_* bump triggers run on the
--                         changed table, name order before 0130's broadcasts
--                         and these — the row already carries the new value)
--   board topic (D2 id-only notice, exactly {entity, id, op} — no row, no
--   rev, the key set PR a pinned for the boards notice; D2's own spec is
--   the five-table {entity, id, op}):
--     * board_access, board_team_access — the visibility-shaping re-read
--   workspace topic (full row, NO rev — D3's workspace revision counter
--   is not built yet; the envelope's rev is optional and the workspace
--   catch-up card adds it):
--     * tags         — entity tag,         row {id, workspace_id, name, description, created_at}
--     * team_members — entity team_member, row {team_id, user_id, workspace_id, role, created_at}
--   board_access / board_team_access also send the same id-only notice on
--   the workspace topic (the ADR's table lists them on board + workspace).
--
-- Composite PKs: the envelope's id is the PK's leading uuid column, per
-- the ADR's table (card_tags/card_assignees/card_counters → card_id;
-- team_members → team_id; board_access/board_team_access → board_id).
--
-- Soft deletes: NONE of these tables has a soft-delete mark. tags are
-- never deleted except the 0067 purge guard (the task's "tags is
-- soft-deleted" premise is wrong — there is no deleted_at on tags; the
-- ADR's own note says "tags are never deleted, 0067"). Hard deletes
-- (purge paths and cascades) ship op='delete' with NO row, the 0130
-- lists/cards hard-delete rule. DISCREPANCY recorded on the card and in
-- the PR.
--
-- Cascades: a card DELETE cascades card_tags/card_assignees away and a
-- tag/workspace/team/board delete cascades its children — the child
-- triggers fire after the parent row is gone. A row whose scope can no
-- longer be resolved (dead board, dead workspace) is SKIPPED, the
-- 0032/0130 pattern — no raise, no events on a topic nobody serves.
-- A live-scope cascade emits one delete per child row.
--
-- Payloads are explicit column lists read from the live schema
-- (information_schema, checked 2026-12-05) — NEVER to_jsonb(NEW)
-- wholesale (A2): no token, email or tombstone column exists on any of
-- these tables, and the pgTAP suite asserts every emitted key set so a
-- later column cannot leak silently.
--
-- A3: every realtime.send is exception-guarded — a failed send never
-- fails the write. Every send is private=true (PR #333's finding:
-- delivery routing follows the row's private column).

-- ── board topic: the join/counter rows + the revision row ─────────────
-- One function, four tables (TG_TABLE_NAME switches). Board resolution
-- follows 0032's bump: the card-side tables resolve through the card
-- (the row's own board_id column, denormalized by 0095's BEFORE
-- triggers, is the fast path; the card lookup covers a legacy null).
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
    v_op := 'delete'; -- hard delete (purge / cascade): id only, no row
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

-- card_tags: insert, update, delete (the 0019 cascade).
drop trigger if exists rt_broadcast_card_tags on public.card_tags;
create trigger rt_broadcast_card_tags
  after insert or update or delete on public.card_tags
  for each row execute function public.rt_board_broadcast_join();

-- card_assignees: insert, update, delete (the 0018 cascade).
drop trigger if exists rt_broadcast_card_assignees on public.card_assignees;
create trigger rt_broadcast_card_assignees
  after insert or update or delete on public.card_assignees
  for each row execute function public.rt_board_broadcast_join();

-- card_counters: the 0074 maintenance trigger is the single write path;
-- it upserts once per comment change, so one broadcast per comment op.
drop trigger if exists rt_broadcast_card_counters on public.card_counters;
create trigger rt_broadcast_card_counters
  after insert or update or delete on public.card_counters
  for each row execute function public.rt_board_broadcast_join();

-- board_revisions: the bump itself (0032's INSERT..ON CONFLICT UPDATE).
-- A board DELETE cascades the revision row away and the dead-board
-- check above skips it — no client can serve a deleted board.
drop trigger if exists rt_broadcast_board_revisions on public.board_revisions;
create trigger rt_broadcast_board_revisions
  after insert or update on public.board_revisions
  for each row execute function public.rt_board_broadcast_join();

-- ── board_access / board_team_access: the D2 id-only notices ──────────
-- {entity, id, op} and NOTHING else — no row (the access column stays
-- off the wire; the client's re-read is RLS-scoped), no rev (the key
-- set PR a pinned for the boards notice; D2's own five-table spec).
-- Each change sends on BOTH topics the ADR's table assigns: the board
-- topic (the board page resyncs) and the workspace topic (the
-- dashboard's roster folds it). Insert/update/delete: a removal is a
-- visibility change for the members who remain (0129's version bump
-- handles the removed member).
create or replace function public.rt_board_access_notice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entity   text;
  v_board    uuid;
  v_topic    text;
  v_ws_topic text;
  v_op       text;
begin
  v_entity := case TG_TABLE_NAME when 'board_access' then 'board_access'
                                 else 'board_team_access' end;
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
$$;

revoke all on function public.rt_board_access_notice()
  from public, anon, authenticated;

drop trigger if exists rt_board_access_notice on public.board_access;
create trigger rt_board_access_notice
  after insert or update or delete on public.board_access
  for each row execute function public.rt_board_access_notice();

drop trigger if exists rt_board_team_access_notice on public.board_team_access;
create trigger rt_board_team_access_notice
  after insert or update or delete on public.board_team_access
  for each row execute function public.rt_board_access_notice();

-- ── workspace topic: tags and team_members (full row, no rev) ─────────
-- D3's workspace revision counter is not built yet, so these carry NO
-- rev — the envelope's rev is optional and the workspace catch-up card
-- (which builds the counter) adds it. Rows are member-visible (the
-- SELECT policies admit members; team_members' role rides the row the
-- way the dashboard already reads it).
create or replace function public.rt_workspace_broadcast_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws     uuid;
  v_topic  text;
  v_op     text;
  v_entity text;
  v_id     uuid;
  v_row    jsonb;
  v_team   uuid;
begin
  -- Branch by table BEFORE touching any record field (plpgsql plans the
  -- whole statement; `new.id` does not exist on team_members and
  -- `new.team_id` does not exist on tags).
  if TG_TABLE_NAME = 'tags' then
    v_entity := 'tag';
    v_ws     := coalesce(new.workspace_id, old.workspace_id);
    v_id     := coalesce(new.id, old.id);
  else
    v_entity := 'team_member';
    v_team   := coalesce(new.team_id, old.team_id);
    v_ws     := coalesce(new.workspace_id, old.workspace_id,
                         (select t.workspace_id from public.teams t where t.id = v_team));
    v_id     := v_team;
  end if;

  -- A dead workspace (a workspace DELETE cascading this row away) has
  -- no topic left: skip, the 0032/0130 pattern.
  if v_ws is null
     or not exists (select 1 from public.workspaces w where w.id = v_ws) then
    return null;
  end if;

  select 'workspace:' || v_ws || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'workspace' and tv.scope_id = v_ws
  ), 1)
  into v_topic;

  if TG_OP = 'DELETE' then
    v_op := 'delete'; -- the 0067 purge / a team delete: id only, no row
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
      jsonb_build_object('entity', v_entity, 'id', v_id, 'op', v_op)
        || case when v_row is null then '{}'::jsonb
                else jsonb_build_object('row', v_row) end,
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_workspace_broadcast_row()
  from public, anon, authenticated;

-- tags: insert, update (the 0023 description), delete (0067's guarded
-- purge / the workspace cascade).
drop trigger if exists rt_broadcast_tags on public.tags;
create trigger rt_broadcast_tags
  after insert or update or delete on public.tags
  for each row execute function public.rt_workspace_broadcast_row();

-- team_members: insert, update (role changes), delete (a member leaving
-- or a team delete cascade — the workspace stays alive, the roster
-- re-read resolves it).
drop trigger if exists rt_broadcast_team_members on public.team_members;
create trigger rt_broadcast_team_members
  after insert or update or delete on public.team_members
  for each row execute function public.rt_workspace_broadcast_row();
