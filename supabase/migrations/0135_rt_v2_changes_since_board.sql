-- 0135: rt v2 — changesSinceBoard: the catch-up replay RPC (card #280,
-- part a). ADR-0030 D4 + the RFC's new read; 0130's change-log view is
-- the source shape, 0032's board_revisions is the cursor.
--
-- The problem: after a gap (a dropped socket, a laptop asleep) the
-- client's revision cursor lags the board's. Today the only heal is a
-- full re-snapshot. This migration gives the client a bounded replay:
-- the change-log entries past revision N, each with the CURRENT row for
-- the changed id, RLS-scoped by the caller's JWT, applied through the
-- same fold as live events. Beyond the bound, or before the replayable
-- window, the RPC answers "snapshot" and the client re-snapshots — the
-- honest fallback, never a guessed state.
--
-- ── The cursor problem, and the rev stamp ─────────────────────────────
-- The client's cursor is board_revisions.revision (the envelope's rev,
-- 0032). The change log's cursor is events.id (0075, monotonic). They
-- are different sequences and they drift: a revision bump with no
-- logged event (0130's documented coverage gap — a list rename logs
-- nothing) advances one without the other. Nothing today correlates
-- them, so "events since revision N" is unanswerable from the events
-- table alone.
--
-- The fix is a stamp, not a second log: events gains a `rev bigint`
-- column, filled by a BEFORE INSERT trigger with the board's committed
-- board_revisions.revision at the moment the event row is written. The
-- op functions write FIRST (the 0032 bump trigger fires during the
-- write statement) and log the event AFTER, in the same transaction —
-- so the stamp reads the bumped value and the envelope the client saw
-- for that write carries the same rev. The stamp is writer-agnostic
-- (a trigger, not a log_event change — direct SQL writers stamp too)
-- and additive: no existing read changes, nothing is rewritten.
--
-- Legacy rows (pre-stamp) keep rev NULL: they cannot be correlated to
-- any revision, so they are simply not replayable. The RPC's retention
-- guard below turns that into the snapshot fallback rather than a
-- silent hole. There is no retention job on events today; the
-- replayable window's lower bound IS the stamp era's start. A future
-- retention job (purging old events) tightens the same guard without
-- touching this file's logic — min(rev) just moves forward.
--
-- ── The RPC: changes_since_board(board_id, since_rev, limit) ──────────
-- Returns one jsonb, two shapes:
--   {"mode":"changes","head_rev":N,"changes":[{change_id, rev, entity,
--     id, op, kind, row}, ...]}   — ordered by the monotonic change_id
--   {"mode":"snapshot","head_rev":N|null} — the client re-snapshots
-- Snapshot answers (each one a case the fold cannot serve from the log):
--   * the board is gone (no revision row — a DELETE cascaded it away)
--   * since_rev >= head — the client is current or ahead; an EMPTY
--     changes answer (mode "changes", changes []), never a rewind: the
--     client's revision must never move backwards
--   * the gap reaches before the replayable window (retention /
--     pre-stamp era): replaying a partial window would look converged
--     while rows stay stale — worse than a snapshot
--   * more than `limit` replayable changes — beyond the bound
--
-- "ids plus current rows" (the RFC's words): each change carries the
-- changed row AS IT IS NOW, read back through the caller's RLS — so a
-- row deleted or hidden during the gap reads as NULL and the client
-- folds a delete. The column lists are the broadcast triggers' pinned
-- sets (0130 lists/cards, 0133 comments/messages, the D2 board read),
-- verbatim: a replay payload is exactly as wide as the live one (A2 —
-- never to_jsonb(row) wholesale, no tombstone or token column named).
--
-- SECURITY INVOKER on purpose: every read inside (events, the current
-- row reads, board_revisions) runs under the caller's policies — a
-- caller with no board access reads zero events and zero rows, and a
-- member who lost access mid-gap gets the snapshot answer with a NULL
-- head (their board_revisions read denies too). RLS is the only gate
-- (the repo's own rule); the function adds none.

-- ── 1. the rev stamp: events.rev = the board's committed revision ─────

alter table public.events add column if not exists rev bigint;

create or replace function public.events_stamp_rev()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- The board's committed revision at event-log time. A dead board
  -- (its revision row cascaded away) stamps NULL — not replayable,
  -- and the RPC's guards never serve it.
  select br.revision into new.rev
  from public.board_revisions br
  where br.board_id = new.board_id;
  return new;
end;
$$;

revoke all on function public.events_stamp_rev() from public, anon, authenticated;

drop trigger if exists events_stamp_rev on public.events;
create trigger events_stamp_rev
  before insert on public.events
  for each row execute function public.events_stamp_rev();

-- The replay read: (board_id, rev) range scan. events_board_idx
-- (board_id, id) cannot serve `rev > N`; this index is the RPC's path.
create index if not exists events_board_rev_idx on public.events (board_id, rev);

-- ── 2. the RPC ─────────────────────────────────────────────────────────

create or replace function public.changes_since_board(
  p_board_id  uuid,
  p_since_rev bigint,
  p_limit     integer default 200
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_head    bigint;
  v_oldest  bigint;
  v_count   bigint;
  v_changes jsonb;
  v_limit   integer := greatest(coalesce(p_limit, 200), 1);
begin
  -- The head cursor. No revision row = the board is gone (0032's
  -- cascade): nothing can be replayed or folded onto it.
  select revision into v_head
  from public.board_revisions
  where board_id = p_board_id;
  if v_head is null then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', null);
  end if;

  -- Current or ahead: nothing to fold. Empty changes, head echoed —
  -- the client's cursor never moves backwards off this answer.
  if p_since_rev is null or p_since_rev >= v_head then
    return jsonb_build_object('mode', 'changes', 'head_rev', v_head,
                              'changes', '[]'::jsonb);
  end if;

  -- Retention: the gap must start inside the replayable window (the
  -- rev-stamped era; a future events-retention job tightens this the
  -- same way). A partial window would look converged and stay stale.
  select min(rev) into v_oldest
  from public.events
  where board_id = p_board_id and rev is not null;
  if v_oldest is null or p_since_rev < v_oldest - 1 then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', v_head);
  end if;

  -- The bound: zero replayable changes, or more than v_limit of them,
  -- is a snapshot, not a (worse) guess. Zero means every bump in the
  -- gap logged no event (the 0130 coverage gap) — the head may carry
  -- row changes the log never recorded, so only a snapshot is honest.
  -- Over the limit, a truncated replay has the same lie as a partial
  -- window. Both counts are bounded: stop at v_limit + 1.
  select count(*) into v_count
  from (
    select 1 from public.events
    where board_id = p_board_id and rev > p_since_rev
    limit v_limit + 1
  ) bounded;
  if v_count = 0 or v_count > v_limit then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', v_head);
  end if;

  -- The changes: log entries past since_rev, each with the CURRENT row
  -- read back through the caller's RLS (a row deleted or hidden during
  -- the gap reads NULL — the client folds a delete; that IS the
  -- removal signal). op is 0130's kind→op mapping, verbatim.
  select coalesce(jsonb_agg(c.change order by c.change_id), '[]'::jsonb)
  into v_changes
  from (
    select r.change_id, jsonb_build_object(
      'change_id', r.change_id,
      'rev',       r.rev,
      'entity',    r.entity,
      'id',        r.id,
      'op',        r.op,
      'kind',      r.kind,
      'row', case
        when r.op = 'delete' then null
        when r.entity = 'list' then (
          select jsonb_build_object(
            'id',          l.id,
            'board_id',    l.board_id,
            'name',        l.name,
            'position',    l.position,
            'description', l.description,
            'client_op',   l.client_op,
            'created_at',  l.created_at)
          from public.lists l where l.id = r.id)
        when r.entity = 'card' then (
          select jsonb_build_object(
            'id',          c.id,
            'board_id',    c.board_id,
            'list_id',     c.list_id,
            'number',      c.number,
            'title',       c.title,
            'description', c.description,
            'position',    c.position,
            'priority',    c.priority,
            'resolved_at', c.resolved_at,
            'resolved_by', c.resolved_by,
            'created_by',  c.created_by,
            'client_op',   c.client_op,
            'created_at',  c.created_at,
            'updated_at',  c.updated_at)
          from public.cards c where c.id = r.id)
        when r.entity = 'board' then (
          select jsonb_build_object(
            'id',                b.id,
            'name',              b.name,
            'description',       b.description,
            'workspace_id',      b.workspace_id,
            'owner_id',          b.owner_id,
            'access_delegation', b.access_delegation,
            'client_op',         b.client_op,
            'retired_at',        b.retired_at,
            'retired_by',        b.retired_by,
            'created_at',        b.created_at,
            'updated_at',        b.updated_at)
          from public.boards b where b.id = p_board_id)
        when r.entity = 'comment' then (
          select jsonb_build_object(
            'id',          cc.id,
            'card_id',     cc.card_id,
            'board_id',    cc.board_id,
            'workspace_id', cc.workspace_id,
            'user_id',     cc.user_id,
            'body',        cc.body,
            'seq',         cc.seq,
            'client_op',   cc.client_op,
            'agent',       cc.agent,
            'edited_at',   cc.edited_at,
            'created_at',  cc.created_at)
          from public.card_comments cc where cc.id = r.id)
        when r.entity = 'message' then (
          select jsonb_build_object(
            'id',           bm.id,
            'board_id',     bm.board_id,
            'workspace_id', bm.workspace_id,
            'user_id',      bm.user_id,
            'body',         bm.body,
            'seq',          bm.seq,
            'client_op',    bm.client_op,
            'agent',        bm.agent,
            'edited_at',    bm.edited_at,
            'created_at',   bm.created_at)
          from public.board_messages bm where bm.id = r.id)
        else null
      end
    ) as change
    from (
      select e.id as change_id,
             e.rev,
             e.entity_type as entity,
             e.entity_id   as id,
             e.kind,
             case
               when e.kind in ('created', 'list.created', 'board.created',
                               'comment.created', 'chat.message')
                 then 'insert'
               when e.kind = 'list.deleted' then 'delete'
               else 'update'
             end as op
      from public.events e
      where e.board_id = p_board_id and e.rev > p_since_rev
      order by e.id
      limit v_limit
    ) r
  ) c;

  return jsonb_build_object('mode', 'changes', 'head_rev', v_head,
                            'changes', v_changes);
end;
$$;

revoke all on function public.changes_since_board(uuid, bigint, integer)
  from public, anon;
grant execute on function public.changes_since_board(uuid, bigint, integer)
  to authenticated;

comment on function public.changes_since_board(uuid, bigint, integer) is
  'RT10 catch-up (card #280): board change-log entries past revision p_since_rev with each changed row as it is now, caller-RLS-scoped; beyond the bound or before the replayable window answers {"mode":"snapshot"} — the client re-snapshots; SECURITY INVOKER, RLS is the only gate';
