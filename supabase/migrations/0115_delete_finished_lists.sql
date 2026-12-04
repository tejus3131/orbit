-- 0115_delete_finished_lists.sql — card #268 (part 1: lists only).
--
-- A list with no OPEN cards can be deleted; resolved cards do not
-- count. Only a person deleting it removes it — nothing deletes a list
-- automatically — and a list holding any open card is refused with the
-- catalogue's PRECONDITION text. Its resolved cards are KEPT with
-- their history.
--
-- cards.list_id references lists with ON DELETE CASCADE (0001), so
-- removing the row would erase those cards. The delete is therefore a
-- MARK: the row stays, gains deleted_at/deleted_by, and is hidden by
-- the lists SELECT policy — RLS is the one gate (L0), so the board
-- snapshot, the offline cache it feeds, the pickers and move targets
-- built from the store, and MCP get_board / get_board_full / get_cards
-- all stop seeing it in the same place. Two trigger guards make the
-- invariants hold for EVERY writer, not just the ops: a deleted list is
-- frozen (no rename, no revive — account deletion may still null its
-- deleted_by stamp, 0011's audit treatment), and no card can be
-- created, moved or reordered into one.
--
-- Unresolve of a card whose list was deleted lands it in the board's
-- first LIVE list (the trail already records 'previous list deleted');
-- with no live list left, the unresolve is refused with "add a list
-- first".
--
-- Not destructive: columns are added and rows are kept, so this is not
-- the contract half of an expand/contract pair.

-- ── 1. the mark ─────────────────────────────────────────────────────────
alter table public.lists
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles (id) on delete set null;

-- ── 2. the one gate: SELECT hides deleted lists ──────────────────────────
-- Every reader of lists — the web board snapshot (and the offline
-- cache and store it feeds), the MCP board reads — goes through this
-- policy, so the deleted list disappears from all of them at once.
-- The row itself stays for the cards that reference it (their FK) and
-- for the two definer helpers below that must see or write it on
-- purpose.
drop policy lists_select_member on public.lists;
create policy lists_select_member on public.lists
  for select using (
    public.user_board_access(board_id) is not null
    and deleted_at is null
  );

-- ── 3. a deleted list is frozen ─────────────────────────────────────────
-- Two layers, by writer. An invoker writer (PostgREST, the ops) is
-- stopped EARLIER and silently: Postgres applies the SELECT policy to
-- UPDATE/DELETE targeting (CREATE POLICY, Table 308), so the hidden row
-- is filtered out before any trigger runs — the rename or revive
-- matches zero rows and changes nothing. This guard is the layer that
-- holds for the writers RLS cannot stop: service_role (BYPASSRLS)
-- scripts and future security-definer paths. The op marks a LIVE row
-- (OLD.deleted_at is null), so the delete itself passes; the purge
-- path stands the guard down. One UPDATE must ride through too:
-- deleting the deleter's account (the deleted_by FK is ON DELETE SET
-- NULL, 0011's audit treatment) — the exception inside is exactly
-- that shape and nothing wider.
create or replace function public.guard_list_frozen()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- The row with deleted_by normalized out. The FK exception below
  -- compares whole rows against it — not a column list — so a column
  -- a later migration adds is held by the freeze automatically.
  v_old public.lists%rowtype;
begin
  -- security definer like the other capsule guards: the row is hidden
  -- by the SELECT policy above, so an invoker guard could not even
  -- read it to know it was deleted.
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return new;
  end if;
  if old.deleted_at is not null then
    -- ONE change rides through: deleting the deleter's account runs a
    -- plain UPDATE here (the FK is ON DELETE SET NULL — 0011's audit
    -- treatment, audit columns lose their author). Exactly deleted_by
    -- going value -> null with nothing else on the row different. A
    -- rename, a revive, a deleted_at wipe — every other change on the
    -- frozen row still raises, for the writers RLS cannot stop.
    v_old := old;
    v_old.deleted_by := null;
    if new.deleted_by is null and old.deleted_by is not null
       and new is not distinct from v_old then
      return new;
    end if;
    raise exception 'this list is deleted — it can no longer be changed';
  end if;
  return new;
end;
$$;

drop trigger if exists lists_deleted_frozen on public.lists;
create trigger lists_deleted_frozen
  before update on public.lists
  for each row execute function public.guard_list_frozen();

-- ── 4. no card lands in a deleted list ──────────────────────────────────
-- The ops (mcp_create_card, mcp_move_card) already refuse a deleted
-- list as NOT_FOUND — the SELECT policy hides it from their existence
-- checks. This is the backstop that makes it true for EVERY writer,
-- including direct PostgREST writes: an insert, or a list_id CHANGE,
-- whose target list is deleted. Cards already sitting in a deleted
-- list (resolved ones — that is the invariant) stay fully editable,
-- so a same-list update must pass.
create or replace function public.guard_card_live_list()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- security definer: the deleted target row is invisible to the
  -- caller under the SELECT policy, so the guard must read past it.
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if exists (select 1 from public.lists l
                where l.id = new.list_id and l.deleted_at is not null) then
      raise exception 'this list is deleted — cards cannot be added to it';
    end if;
  elsif new.list_id is distinct from old.list_id then
    if exists (select 1 from public.lists l
                where l.id = new.list_id and l.deleted_at is not null) then
      raise exception 'this list is deleted — cards cannot be moved into it';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists cards_live_list_guard on public.cards;
create trigger cards_live_list_guard
  before insert or update on public.cards
  for each row execute function public.guard_card_live_list();

-- ── 5. the mark is a definer write ──────────────────────────────────────
-- An invoker UPDATE can never produce a row the SELECT policy hides:
-- Postgres re-checks the SELECT policy against the NEW row whenever an
-- UPDATE reads the relation (any WHERE does — CREATE POLICY,
-- Table 308), so `deleted_at is null` would refuse the marked row. The
-- delete is therefore written by this narrow definer helper —
-- unresolve_card's shape: every rule restated inside, because the
-- helper is callable directly (RPC) and is the binding gate.
create or replace function public.mark_list_deleted(p_list_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board uuid;
begin
  -- SECURITY DEFINER contract:
  --   * Visibility: reads public.lists past the SELECT policy — the
  --     point of the helper: it must see the live row to mark it.
  --   * Scope: answers for the JWT subject only (user_board_access);
  --     the actor is auth.uid(), who becomes deleted_by.
  --   * Writes: lists.deleted_at/deleted_by on ONE row — nothing else.
  select l.board_id into v_board
  from public.lists l
  where l.id = p_list_id and l.deleted_at is null;
  -- A missing, invisible or already-deleted list: through the op the
  -- caller gets NOT_FOUND or already-gone; here the race answer only.
  if v_board is null then return false; end if;
  if public.user_board_access(v_board) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  -- #268: only OPEN cards refuse. Resolved cards never count — they
  -- stay, with their timeline, under the hidden row.
  if exists (select 1 from public.cards c
             where c.list_id = p_list_id and c.resolved_at is null) then
    perform public.orb_raise('PRECONDITION', 'this list still has open cards — move or resolve them first', jsonb_build_object('entity', 'list'));
  end if;
  update public.lists
  set deleted_at = now(), deleted_by = auth.uid()
  where id = p_list_id and deleted_at is null;
  -- False = a teammate's delete landed first (the mark lost the race):
  -- the caller's already_gone answer is the op's to give.
  return found;
end;
$$;

comment on function public.mark_list_deleted(uuid) is
  'The #268 delete mark (lists.deleted_at/deleted_by) — security definer because the lists SELECT policy hides deleted rows and an invoker UPDATE can never produce a row that policy hides (CREATE POLICY re-checks SELECT policies on the new row); every rule (live list, edit access, no open cards) is restated inside';

revoke execute on function public.mark_list_deleted(uuid) from public, anon;
grant  execute on function public.mark_list_deleted(uuid) to authenticated, service_role;

-- ── 6. mcp_delete_list: latest definition 0114_offline_conflicts.sql ────
-- + #268: the delete is the mark above, and only OPEN cards refuse.
-- Resolved cards never counted, so their list can finally be deleted
-- without erasing them. The already-gone idempotency (#257) is
-- unchanged: a soft-deleted list is invisible under the new SELECT
-- policy, so the replay lands on the 'list.deleted' trail row exactly
-- like the legacy hard-deleted rows did — gone and invisible stay the
-- same NOT_FOUND for anyone without edit access.
create or replace function public.mcp_delete_list(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_list_id uuid;
  v_board_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_list_id := (p_arg->>'list_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a NULL
  -- workspace and saw the permission error instead. Since 0115 this
  -- also catches a soft-deleted list (hidden by the SELECT policy) the
  -- same way it always caught a hard-deleted one.
  if not exists (select 1 from public.lists l where l.id = v_list_id) then
    -- #257: gone ≠ refused. A caller who could still delete on the
    -- board the trail anchors gets the informative success; everyone
    -- else keeps the refusal below, identical for gone and invisible
    -- rows.
    select e.board_id into v_board_id
    from public.events e
    where e.entity_type = 'list' and e.entity_id = v_list_id and e.kind = 'list.deleted'
    order by e.id desc
    limit 1;
    if v_board_id is not null and public.user_board_access(v_board_id) = 'edit' then
      return jsonb_build_object('ok', true, 'data', jsonb_build_object(
        'list_id', v_list_id, 'board_id', v_board_id, 'deleted', false, 'already_gone', true));
    end if;
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id))
       or not public.mcp_op_ok(p_ws_ops, 'delete_list', (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  select l.board_id into v_board_id from public.lists l where l.id = v_list_id;
  -- #268: the delete is the mark — the row STAYS (cards.list_id would
  -- cascade). The definer helper above is the one write path for it
  -- (an invoker UPDATE is refused by the SELECT policy's new-row
  -- check), and the edit tier it demands is the tier the old delete
  -- policy demanded, so who may delete a list did not change.
  if public.mark_list_deleted(v_list_id) then
    -- The trail anchors the already-gone replay above (entity_id has no
    -- FK on purpose) and rides the events channel that live boards fold.
    perform public.log_event(p_user_id, 'list.deleted', 'list', v_list_id, v_board_id, null,
                             '{}'::jsonb);
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_list_id, 'board_id', v_board_id, 'deleted', true));
  end if;
  -- The mark lost a race with a teammate's delete: the same answer the
  -- trail-anchored replay gives (#257), and no second event.
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_list_id, 'board_id', v_board_id, 'deleted', false, 'already_gone', true));

end;
$$;

-- ── 7. unresolve_card: latest definition 0097_error_catalogue.sql ────────
-- + #268: a deleted list is as good as gone (the frozen list may also
-- be a legacy hard delete), so the fallback is the board's first LIVE
-- list, and an all-deleted board refuses with "add a list first".
-- security definer (0097) — it reads lists past the SELECT policy on
-- purpose, so BOTH list reads here filter deleted_at explicitly.
create or replace function public.unresolve_card(p_card_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_board    uuid;
  v_list     uuid;
  v_user     uuid := auth.uid();
  v_pos      double precision;
  v_below    double precision;
  v_above    double precision;
  v_list_gone boolean := false;
begin
  if p_card_id is null or v_user is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  select c.board_id, c.list_id into v_board, v_list
  from public.cards c
  where c.id = p_card_id and c.resolved_at is not null;
  if v_board is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  if public.user_board_access(v_board) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;

  if not exists (select 1 from public.lists l where l.id = v_list and l.deleted_at is null) then
    -- The frozen list is deleted (0115) or a legacy hard delete: fall
    -- back to the board's first LIVE list — and SAY SO in the trail.
    v_list_gone := true;
    select l.id into v_list from public.lists l
    where l.board_id = v_board and l.deleted_at is null
    order by l.position asc
    limit 1;
    if v_list is null then
      perform public.orb_raise('PRECONDITION', 'the board has no lists to restore this card to — add a list first', jsonb_build_object('entity', 'board'));
    end if;
    v_pos := public.allocate_card_position(v_list);
  else
    -- Position healing: the old slot may collide with neighbors that
    -- moved while the card was hidden. Fractional positions let us take
    -- the exact midpoint of the current neighbors.
    select c.position into v_pos from public.cards c where c.id = p_card_id;
    if exists (
      select 1 from public.cards c
      where c.list_id = v_list
        and c.id <> p_card_id
        and c.resolved_at is null
        and c.position = v_pos
    ) then
      select max(c.position) into v_below from public.cards c
      where c.list_id = v_list and c.id <> p_card_id
        and c.resolved_at is null and c.position < v_pos;
      select min(c.position) into v_above from public.cards c
      where c.list_id = v_list and c.id <> p_card_id
        and c.resolved_at is null and c.position > v_pos;
      v_pos := (coalesce(v_below, v_pos - 1) + coalesce(v_above, v_pos + 1)) / 2;
    end if;
  end if;

  update public.cards
  set resolved_at = null, resolved_by = null, list_id = v_list, position = v_pos
  where id = p_card_id;
  perform public.log_event(v_user, 'unresolved', 'card', p_card_id, v_board, p_card_id, '{}'::jsonb);
  if v_list_gone then
    perform public.log_event(v_user, 'moved', 'card', p_card_id, v_board, p_card_id, jsonb_build_object(
      'to', (select l.name from public.lists l where l.id = v_list),
      'reason', 'previous list deleted'
    ));
  end if;
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('card_id', p_card_id, 'resolved', false, 'list_id', v_list));
end;
$function$;

-- ── 8. the idempotent create replay must see its own deleted row ────────
-- mcp_create_list answers a replayed create with "the existing row,
-- wherever it sits now" (#257). A row the caller has since deleted is
-- invisible under the new SELECT policy, so the lookup needs one
-- definer read. The caller has already proven board access by then,
-- and client_op is the caller's own random stamp, so the helper leaks
-- nothing beyond the id of the row the caller itself minted.
create or replace function public.list_id_by_client_op(p_board_id uuid, p_client_op uuid)
returns uuid
language sql
security definer
set search_path = public
as $$
  select l.id
  from public.lists l
  where l.board_id = p_board_id
    and l.client_op = p_client_op
  limit 1;
$$;

comment on function public.list_id_by_client_op(uuid, uuid) is
  'The list id behind a provisional create stamp, live or deleted — security definer because the lists SELECT policy (0115) hides deleted rows and the idempotent create replay (#257) must still find its own row';

revoke execute on function public.list_id_by_client_op(uuid, uuid) from public, anon;
grant  execute on function public.list_id_by_client_op(uuid, uuid) to authenticated, service_role;

-- ── 9. mcp_create_list: latest definition 0114_offline_conflicts.sql ────
-- + the two client_op lookups now read through the helper above, so a
-- replay whose list was created AND deleted since still answers with
-- the durable id instead of CONFLICT. Nothing else changes.
create or replace function public.mcp_create_list(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_pos double precision;
  v_new_id uuid;
  v_name text;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'create_list', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- A board the caller cannot see used to die with an opaque RLS
  -- crash at the insert; view-only members got the same. Both get a
  -- precise error before the insert now.
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if public.user_board_access(v_board_id) = 'view' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list'));
  end if;
  -- The web writer's cleanText contract: a present name is trimmed and
  -- must not be empty; an ABSENT name keeps the agent default.
  v_name := case when p_arg ? 'name' then left(btrim(coalesce(p_arg->>'name', '')), 80)
                 else 'New list' end;
  if p_arg ? 'name' and nullif(v_name, '') is null then
    perform public.orb_raise('VALIDATION', 'List name cannot be empty');
  end if;
  -- Idempotent create (#257): this client_op already minted a list for
  -- this user — the create is a RETRY (offline queue replay, a lost
  -- ACK). Answer with the existing row, wherever it sits now — deleted
  -- included (the definer helper sees past the SELECT policy, 0115);
  -- no second list, no second 'created' event.
  if p_arg ? 'client_op' and nullif(p_arg->>'client_op', '') is not null then
    v_new_id := public.list_id_by_client_op(v_board_id, (p_arg->>'client_op')::uuid);
    if v_new_id is not null then
      return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_new_id));
    end if;
  end if;
  -- Atomic append: same guarantee as cards, per board.
  v_pos := public.allocate_list_position(v_board_id);
  insert into public.lists (board_id, name, position, client_op)
  values (v_board_id, v_name, v_pos,
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  -- The race the fast path cannot see: two sends of the same client_op
  -- in flight at once. The partial unique index collapses them into
  -- one row; the loser reads the winner's id back out below.
  on conflict (client_op) where client_op is not null do nothing
  returning id into v_new_id;
  if v_new_id is null then
    v_new_id := public.list_id_by_client_op(v_board_id, (p_arg->>'client_op')::uuid);
    if v_new_id is null then
      perform public.orb_raise('CONFLICT', 'that client_op is already in use');
    end if;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_new_id));
  end if;
  perform public.log_event(p_user_id, 'list.created', 'list', v_new_id, v_board_id, null,
                           jsonb_build_object('name', v_name));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_new_id));

end;
$$;

-- ── grants: every redefined signature restated, so the web path's
-- legality never depends on an older migration (0103's pattern). ─────
revoke execute on function public.mcp_delete_list(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_delete_list(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.unresolve_card(uuid) from anon;
revoke execute on function public.unresolve_card(uuid) from public;
grant  execute on function public.unresolve_card(uuid) to authenticated, service_role;
revoke execute on function public.mcp_create_list(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_list(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
