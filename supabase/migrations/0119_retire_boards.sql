-- 0119_retire_boards.sql — card #268 (part 2: boards).
--
-- A board with no OPEN cards can be RETIRED: it leaves the dashboard,
-- the pickers and the default search, becomes read-only, and keeps
-- everything — lists, cards, chat, comments, history. Links and mentions
-- still open it. Nothing is deleted, so nothing is lost: reviving (from
-- workspace settings, or the MCP surface) puts it back exactly as it
-- was. Only a person retires or revives a board — nothing does either
-- automatically.
--
-- The retire precondition is the same predicate as the finished-list
-- delete (0115): `resolved_at is null` counts, resolved cards never do.
-- The retire/revive right is the delete right (0112's boards_delete_admin
-- ladder): the member creator or the workspace owner/admin.
--
-- Read-only is enforced in the DATABASE for every writer, not just the
-- UI: a retired board freezes its own row (rename, description, the
-- delegation switch) and every content writer — cards, lists, chat
-- messages, comments, tag links, assignees — refuses writes whose board
-- is retired. The purge paths (orbit.purge) stand every guard down, and
-- the account-deletion writers (FK set-nulls/cascades at trigger depth
-- > 1, the departed-owner handover with its own role + GUC window)
-- ride through untouched, the 0112/0115 lesson restated for each guard.
--
-- The permanent purge leaves the USER surfaces (#268): delete_board —
-- web and MCP — now RETIRES, the workspace danger zone loses "purge all
-- boards". Hard delete stays a database rule, narrowed to the one shape
-- that loses nothing a person made: a board that never had a card or a
-- chat message. purge_board / purge_workspace_boards / orbit.purge KEEP
-- their definitions and grants on purpose — the old web build still
-- calls them during the deploy window (the DB ships before the web
-- build), and the MCP contract harness tears its world down through
-- them. The old build's typed purge confirm lands on the redefined
-- delete op and RETIRES instead — the safe direction.

-- ── 1. the mark ─────────────────────────────────────────────────────────
alter table public.boards
  add column if not exists retired_at timestamptz,
  add column if not exists retired_by uuid references public.profiles (id) on delete set null;

-- ── 2. the sanctioned writer (the 0115 mark pattern) ──────────────────────
-- An invoker UPDATE can set retired_at directly (the boards UPDATE
-- policy is the edit tier, which is broader than the retire right), so
-- the mark is written by this narrow definer helper — every rule
-- restated inside, because the helper is callable directly (RPC) and is
-- the binding gate. The guard below recognizes exactly this writer.
create or replace function public.set_board_retired(p_board_id uuid, p_retired boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws      uuid;
  v_owner   uuid;
  v_retired timestamptz;
begin
  -- SECURITY DEFINER contract:
  --   * Visibility: reads public.boards as the definer — retired boards
  --     stay SELECT-visible (links and mentions open them), so nothing is
  --     hidden here; the point is that the rules below, not the caller's
  --     RLS, decide.
  --   * Scope: answers for the JWT subject only; the actor is
  --     auth.uid(), who becomes retired_by.
  --   * Writes: boards.retired_at / boards.retired_by on ONE row —
  --     nothing else.
  if p_board_id is null or auth.uid() is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  select b.workspace_id, b.owner_id, b.retired_at into v_ws, v_owner, v_retired
  from public.boards b where b.id = p_board_id;
  if v_ws is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- The retire/revive right is the delete right: the member creator or
  -- the workspace owner/admin (0112's boards_delete_admin ladder).
  if not (
       (v_owner = auth.uid()
        and exists (select 1 from public.workspace_members wm
                    where wm.workspace_id = v_ws and wm.user_id = auth.uid()))
       or coalesce(public.user_workspace_role(v_ws), '') in ('owner', 'admin')
     ) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if p_retired then
    -- #268: only OPEN cards refuse — the same predicate as 0115. Resolved
    -- cards stay with their timeline; the board keeps everything.
    if exists (select 1 from public.cards c
               where c.board_id = p_board_id and c.resolved_at is null) then
      perform public.orb_raise('PRECONDITION', 'this board still has open cards — resolve them first', jsonb_build_object('entity', 'board'));
    end if;
    -- False = already retired: the caller's already-answer to give.
    if v_retired is not null then return false; end if;
  else
    -- False = already live.
    if v_retired is null then return false; end if;
  end if;
  -- The boards guard admits exactly this writer: the helper's definer
  -- role inside its own transaction-local GUC window (the 0112
  -- clear_departed_member_access shape) — and the window CLOSES with the
  -- write, so nothing later in the same transaction rides it.
  perform set_config('orbit.board_retire', 'on', true);
  if p_retired then
    update public.boards
    set retired_at = now(), retired_by = auth.uid()
    where id = p_board_id;
  else
    update public.boards
    set retired_at = null, retired_by = null
    where id = p_board_id;
  end if;
  perform set_config('orbit.board_retire', '', true);
  return found;
end;
$$;

comment on function public.set_board_retired(uuid, boolean) is
  'The #268 retire/revive mark (boards.retired_at/retired_by) — security definer because an invoker UPDATE could set the columns directly and bypass the retire right and its no-open-cards precondition; every rule (the delete-tier right, the open-card precondition, the idempotent already-answer) is restated inside';

revoke execute on function public.set_board_retired(uuid, boolean) from public, anon;
grant  execute on function public.set_board_retired(uuid, boolean) to authenticated, service_role;

-- ── 3. the boards guard: the mark is the helper's, the retired row is frozen ──
-- Two rules, one trigger:
--   * The retire columns change ONLY through the sanctioned helper (its
--     definer role inside the orbit.board_retire window) — except one FK
--     writer: deleting the retirer's account nulls retired_by (ON DELETE
--     SET NULL, 0011's audit treatment), exactly that shape and nothing
--     wider. This is what stops an editor from retiring a board by
--     direct column write (bypassing the open-card precondition) or
--     reviving one by direct write (bypassing the right).
--   * A retired row is FROZEN for every other writer: rename,
--     description, the delegation switch — revive it first. The writers
--     that must ride through are exactly 0112's set: the FK set-nulls of
--     account deletion (owner_id / retired_by -> null, at trigger depth
--     a client's own UPDATE can never reach) and the departed-owner
--     handover (clear_departed_member_access, its definer role inside
--     the orbit.board_owner_handover window).
create or replace function public.guard_board_retire()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_retire_role   text;
  v_handover_role text;
  -- The row with retired_by (and boards_touch's updated_at bump)
  -- normalized out: the FK exception below compares whole rows, so a
  -- column a later migration adds is held by the freeze automatically.
  v_old           public.boards%rowtype;
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- A board is never born retired: only the helper writes the mark,
    -- and it only updates existing rows.
    if new.retired_at is not null or new.retired_by is not null then
      raise exception 'a new board cannot be created retired — retire it through the retire action';
    end if;
    return new;
  end if;

  if new.retired_at is distinct from old.retired_at
     or new.retired_by is distinct from old.retired_by then
    -- Who owns the sanctioned writer? Clients connect as authenticated;
    -- the helper runs as its definer role, inside its own GUC window.
    select p.rolname into v_retire_role
    from pg_catalog.pg_proc f
    join pg_catalog.pg_roles p on p.oid = f.proowner
    where f.oid = 'public.set_board_retired(uuid, boolean)'::pg_catalog.regprocedure;
    -- The ONE other writer: deleting the retirer's account (the FK is ON
    -- DELETE SET NULL — 0011's audit treatment). Exactly retired_by
    -- going value -> null, nothing else on the row different. A retire,
    -- a revive, a retired_at wipe — every other change on the columns
    -- still raises, for any writer the role+GUC window does not name.
    v_old := old;
    v_old.retired_by := null;
    v_old.updated_at := new.updated_at;
    if new.retired_at is not distinct from old.retired_at
       and new.retired_by is null and old.retired_by is not null
       and new is not distinct from v_old then
      return new;
    end if;
    if v_retire_role is not null
       and current_user = v_retire_role
       and coalesce(current_setting('orbit.board_retire', true), '') = 'on' then
      return new;
    end if;
    raise exception 'board retirement can only change through the retire and revive actions';
  end if;

  -- The row IS retired: frozen for every writer except 0112's internal
  -- set. guard_board_columns already owns owner_id's rules; this owns
  -- the content columns.
  if old.retired_at is not null then
    if pg_trigger_depth() > 1 then
      return new;
    end if;
    select p.rolname into v_handover_role
    from pg_catalog.pg_proc f
    join pg_catalog.pg_roles p on p.oid = f.proowner
    where f.oid = 'public.clear_departed_member_access()'::pg_catalog.regprocedure;
    if v_handover_role is not null
       and current_user = v_handover_role
       and coalesce(current_setting('orbit.board_owner_handover', true), '') = 'on' then
      return new;
    end if;
    raise exception 'this board is retired — revive it first';
  end if;
  return new;
end;
$$;

drop trigger if exists boards_retire_guard on public.boards;
create trigger boards_retire_guard
  before insert or update on public.boards
  for each row execute function public.guard_board_retire();

-- ── 4. read-only for EVERY content writer ─────────────────────────────────
-- The ops refuse first with their catalogue errors; these triggers are
-- the backstop that makes read-only true for direct PostgREST writes
-- and any future writer. One shared shape:
--   * orbit.purge stands the guard down (the purge paths, harness
--     teardown).
--   * pg_trigger_depth() > 1 rides through — the ONLY writers there are
--     FK actions (a client's own statement is depth 0 and its triggers
--     depth 1): account deletion's set-nulls (cards.created_by,
--     lists.deleted_by) and cascades (board_messages.user_id,
--     card_comments.user_id, card_assignees.user_id) must never be
--     blocked by a retirement, the 0112/0115 lesson.
--   * Everything else whose board is retired raises the same text a
--     person and an agent can both act on.

create or replace function public.guard_card_retired_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return new;
  end if;
  if pg_trigger_depth() > 1 then
    return new;
  end if;
  if exists (select 1 from public.boards b
             where b.id = new.board_id and b.retired_at is not null) then
    raise exception 'this board is retired — revive it first';
  end if;
  return new;
end;
$$;

drop trigger if exists cards_retired_board_guard on public.cards;
create trigger cards_retired_board_guard
  before insert or update on public.cards
  for each row execute function public.guard_card_retired_board();

create or replace function public.guard_list_retired_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return new;
  end if;
  if pg_trigger_depth() > 1 then
    return new;
  end if;
  if exists (select 1 from public.boards b
             where b.id = new.board_id and b.retired_at is not null) then
    raise exception 'this board is retired — revive it first';
  end if;
  return new;
end;
$$;

drop trigger if exists lists_retired_board_guard on public.lists;
create trigger lists_retired_board_guard
  before insert or update on public.lists
  for each row execute function public.guard_list_retired_board();

create or replace function public.guard_message_retired_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on'
     or pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if exists (select 1 from public.boards b
             where b.id = (case when tg_op = 'DELETE' then old.board_id else new.board_id end)
               and b.retired_at is not null) then
    raise exception 'this board is retired — revive it first';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists board_messages_retired_board_guard on public.board_messages;
create trigger board_messages_retired_board_guard
  before insert or update or delete on public.board_messages
  for each row execute function public.guard_message_retired_board();

create or replace function public.guard_comment_retired_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board uuid;
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on'
     or pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  v_board := (case when tg_op = 'DELETE' then old.card_id else new.card_id end);
  if exists (select 1 from public.cards c
             join public.boards b on b.id = c.board_id
             where c.id = v_board and b.retired_at is not null) then
    raise exception 'this board is retired — revive it first';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists card_comments_retired_board_guard on public.card_comments;
create trigger card_comments_retired_board_guard
  before insert or update or delete on public.card_comments
  for each row execute function public.guard_comment_retired_board();

create or replace function public.guard_card_tag_retired_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on'
     or pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if exists (select 1 from public.cards c
             join public.boards b on b.id = c.board_id
             where c.id = (case when tg_op = 'DELETE' then old.card_id else new.card_id end)
               and b.retired_at is not null) then
    raise exception 'this board is retired — revive it first';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists card_tags_retired_board_guard on public.card_tags;
create trigger card_tags_retired_board_guard
  before insert or delete on public.card_tags
  for each row execute function public.guard_card_tag_retired_board();

create or replace function public.guard_card_assignee_retired_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on'
     or pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if exists (select 1 from public.cards c
             join public.boards b on b.id = c.board_id
             where c.id = (case when tg_op = 'DELETE' then old.card_id else new.card_id end)
               and b.retired_at is not null) then
    raise exception 'this board is retired — revive it first';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists card_assignees_retired_board_guard on public.card_assignees;
create trigger card_assignees_retired_board_guard
  before insert or delete on public.card_assignees
  for each row execute function public.guard_card_assignee_retired_board();

-- ── 5. mcp_delete_board: latest definition 0097_error_catalogue.sql ────────
-- + #268: the op RETIRES. force is gone — no user-facing path purges a
-- board anymore; a board that never had a card or a message can still
-- hard-delete, but only through direct SQL (the guard below), which no
-- user surface is. The already-retired replay answers already_retired
-- (idempotent like the finished-list delete), so the offline queue's
-- board-deleted records drain cleanly.
create or replace function public.mcp_delete_board(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path = 'public'
as $$
declare
  v_board_id uuid;
  v_name     text;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  -- Retired boards stay SELECT-visible (links and mentions open them),
  -- so this existence check sees them — the replay lands on the
  -- already_retired answer below, not on a NOT_FOUND.
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'delete_board', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The retire itself: the definer helper owns the right (the delete
  -- tier) and the open-card precondition. Nothing is removed.
  if public.set_board_retired(v_board_id, true) then
    select b.name into v_name from public.boards b where b.id = v_board_id;
    perform public.log_event(p_user_id, 'board.retired', 'board', v_board_id, v_board_id, null,
                             jsonb_build_object('name', v_name));
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'board_id', v_board_id, 'retired', true,
      'note', 'retired, not deleted — nothing was removed; revive it from workspace settings'));
  end if;
  -- A teammate's retire landed first (or a replay): the same answer the
  -- trail-anchored replay gives, and no second event.
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'board_id', v_board_id, 'retired', false, 'already_retired', true));

end;
$$;

-- ── 6. mcp_revive_board: the new op (#268) ────────────────────────────────
-- The revive right is the retire right (the delete tier). Web and MCP
-- call the same helper, so the rules cannot drift (ADR-5). The op is
-- also the web's RPC — the workspace settings page's Revive button.
create or replace function public.mcp_revive_board(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path = 'public'
as $$
declare
  v_board_id uuid;
  v_name     text;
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
       or not public.mcp_op_ok(p_ws_ops, 'revive_board', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.set_board_retired(v_board_id, false) then
    select b.name into v_name from public.boards b where b.id = v_board_id;
    perform public.log_event(p_user_id, 'board.revived', 'board', v_board_id, v_board_id, null,
                             jsonb_build_object('name', v_name));
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'board_id', v_board_id, 'revived', true));
  end if;
  -- Already live: nothing to do, no second event.
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'board_id', v_board_id, 'revived', false, 'already_live', true));

end;
$$;

-- ── 7. guard_board_delete: latest definition 0085_rebrand_orbit.sql ─────────
-- + #268: hard delete is a database rule now, narrowed to the one shape
-- that loses nothing a person made — a board that never had a card or a
-- chat message. (Events die with the board via the events.board_id ON
-- DELETE CASCADE — a board.created/renamed trail alone does not count
-- as work.) No user surface reaches this: the op retires, the purge
-- paths stand the guard down. The trigger stays the invariant layer for
-- direct SQL (service scripts, future code).
create or replace function public.guard_board_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return old;
  end if;
  if exists (select 1 from public.cards c where c.board_id = old.id) then
    raise exception 'this board holds cards and cannot be hard-deleted — retire it instead (nothing is lost; it can be revived)';
  end if;
  if exists (select 1 from public.board_messages m where m.board_id = old.id) then
    raise exception 'this board holds chat messages and cannot be hard-deleted — retire it instead (nothing is lost; it can be revived)';
  end if;
  return old;
end;
$$;

-- ── 8. guard_workspace_delete: latest definition 0085_rebrand_orbit.sql ──────
-- + #268: the same never-had-work rule, workspace-wide. A workspace
-- cannot be deleted while other members remain, while any board holds
-- a card, or while any board holds a chat message — retiring boards is
-- the path for finished work; empty boards delete with the workspace
-- (the purge stand-down below, unchanged).
create or replace function public.guard_workspace_delete() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cards int;
  v_messages int;
  v_members int;
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return old;
  end if;
  select count(*) into v_members
  from public.workspace_members
  where workspace_id = old.id and user_id <> old.owner_id;
  if v_members > 0 then
    raise exception 'this workspace still has % other member% — remove them (or transfer ownership) before deleting; their boards and content would go with it',
      v_members, case when v_members = 1 then '' else 's' end;
  end if;
  select count(*) into v_cards
  from public.cards c
  join public.boards b on b.id = c.board_id
  where b.workspace_id = old.id;
  if v_cards > 0 then
    raise exception 'boards in this workspace still hold % card% — work cannot be deleted; the workspace keeps its boards (retire the finished ones)',
      v_cards, case when v_cards = 1 then '' else 's' end;
  end if;
  select count(*) into v_messages
  from public.board_messages m
  join public.boards b on b.id = m.board_id
  where b.workspace_id = old.id;
  if v_messages > 0 then
    raise exception 'boards in this workspace still hold % chat message% — work cannot be deleted; the workspace keeps its boards',
      v_messages, case when v_messages = 1 then '' else 's' end;
  end if;
  perform set_config('orbit.purge', 'on', true);
  return old;
end;
$$;

-- ── 9. mcp_exec: the latest definition (0100) + the revive dispatch ────────
-- The thin dispatcher stays thin: one line for the new op, byte-identical
-- everywhere else.
drop function if exists public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid);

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
  if p_user_id is null or not exists (select 1 from public.profiles where id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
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

-- ── 10. the full workspace grant: + revive_board (0100's list, #268) ──────
-- The parity test in src/lib/mcp-permissions.test.sql pins this list to
-- the taxonomy, so the taxonomy grows the op in the same PR.
create or replace function public.orb_workspace_ops_all() returns text[]
language sql immutable
set search_path = public
as $$
  select array[
    'add_comment', 'add_team_member', 'check_mention_access', 'create_board', 'create_card',
    'create_list', 'create_tag', 'create_team', 'delete_board',
    'delete_board_message', 'delete_comment', 'delete_list',
    'edit_board_message', 'edit_comment', 'get_board', 'get_board_full',
    'get_card_events', 'get_cards', 'get_me', 'get_user',
    'grant_board_access', 'invite_member', 'list_board_messages',
    'list_boards', 'list_comments', 'list_pending_invites', 'list_tags',
    'list_teams', 'list_workspace_members', 'list_workspaces',
    'merge_tags', 'move_card', 'post_board_message',
    'remove_team_member', 'rename_board', 'rename_list', 'rename_tag',
    'request_board_access', 'resolve_access_request', 'resolve_card',
    'revive_board', 'search', 'unresolve_card', 'update_board',
    'update_card', 'update_list', 'update_team'
  ]::text[]
$$;

-- ── grants: every redefined signature restated, so the web path's ────────
-- legality never depends on an older migration (0103/0115's pattern).
revoke execute on function public.mcp_delete_board(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_delete_board(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_revive_board(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_revive_board(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.orb_workspace_ops_all() from public, anon;
grant  execute on function public.orb_workspace_ops_all() to authenticated, service_role;
revoke execute on function public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid) from public, anon, authenticated;
grant  execute on function public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid) to service_role;
