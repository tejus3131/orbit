-- Lists can be arranged: their order, several in one column, and a list that
-- finishes the cards moved into it (ADR-0037).
--
-- 1. lists.column_id: lists with the same one share a column. Every list
--    starts with a column of its own, so no board looks different. An id, not
--    "sits under the list before it": deleting or moving the top list of a
--    column must not hang the rest under a neighbour.
-- 2. The lists of a column always stand next to each other in `position`
--    order, so sorting by position alone still gives the board's order.
--    move_list is the one writer of both.
-- 3. lists.resolves_cards, off by default: moving a card in resolves it.
--    Cards already in the list stay as they are when it is turned on.

alter table public.lists
  add column column_id uuid not null default gen_random_uuid(),
  add column resolves_cards boolean not null default false;

-- A board's live lists in order, each with the number of its column (1 is the
-- leftmost). What get_board and move_list answer with.
create function public.board_layout(p_board_id uuid)
returns table (list_id uuid, column_number bigint, place bigint)
language sql
stable
set search_path = public
as $$
  with l as (
    select x.id, x.position, x.column_id,
           min(x.position) over (partition by x.column_id) as column_start
    from public.lists x
    where x.board_id = p_board_id and x.deleted_at is null
  )
  select id,
         dense_rank() over (order by column_start, column_id),
         row_number() over (order by column_start, column_id, position, id)
  from l
$$;
revoke all on function public.board_layout(uuid) from public, anon;
grant execute on function public.board_layout(uuid) to authenticated, service_role;

create function public.mcp_move_list(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_id     uuid := (p_arg->>'list_id')::uuid;
  v_ref    uuid := coalesce((p_arg->>'before_list_id')::uuid, (p_arg->>'after_list_id')::uuid);
  v_before boolean := p_arg->>'before_list_id' is not null;
  v_stack  boolean := coalesce((p_arg->>'stack')::boolean, false);
  v_board  uuid;
  v_ws     uuid;
  v_column uuid;
  v_old    text;
  v_new    text;
  v_ids    uuid[];
  v_at     int;
  v_prev   double precision;
  v_next   double precision;
  v_layout jsonb;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select l.board_id, b.workspace_id into v_board, v_ws
  from public.lists l join public.boards b on b.id = l.board_id where l.id = v_id;
  if v_board is null then
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'update_list', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_board) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_board, 'List'), jsonb_build_object('entity', 'list'));
  end if;
  if p_arg->>'before_list_id' is not null and p_arg->>'after_list_id' is not null then
    perform public.orb_raise('VALIDATION', 'pass before_list_id or after_list_id, not both', jsonb_build_object('entity', 'list'));
  end if;
  if v_ref = v_id then
    perform public.orb_raise('VALIDATION', 'a list cannot be placed next to itself', jsonb_build_object('entity', 'list'));
  end if;
  if v_stack and v_ref is null then
    perform public.orb_raise('VALIDATION', 'stack needs before_list_id or after_list_id: the list to share a column with', jsonb_build_object('entity', 'list'));
  end if;
  -- One move at a time per board: each reads the order the last one left.
  perform pg_advisory_xact_lock(hashtextextended('lists:' || v_board::text, 0));
  if v_ref is not null and not exists (
    select 1 from public.lists l where l.id = v_ref and l.board_id = v_board and l.deleted_at is null) then
    perform public.orb_raise('NOT_FOUND', 'the other list is not on this board', jsonb_build_object('entity', 'list'));
  end if;
  select string_agg(column_number || ':' || list_id, ',' order by place) into v_old from public.board_layout(v_board);

  -- The order without this list, then the place it goes to: v_at is the
  -- number of lists that will stand before it.
  select array_agg(list_id order by place) into v_ids from public.board_layout(v_board) where list_id <> v_id;
  if v_stack then
    select l.column_id into v_column from public.lists l where l.id = v_ref;
    v_at := array_position(v_ids, v_ref) - v_before::int;
  else
    -- A column of its own, beside the whole column of the other list. With no
    -- other list named: beside the column it is in now.
    select max(array_position(v_ids, m.id)), min(array_position(v_ids, m.id)) - 1 into v_at, v_prev
    from public.lists m
    where m.board_id = v_board and m.deleted_at is null and m.id <> v_id
      and m.column_id = (select l.column_id from public.lists l where l.id = coalesce(v_ref, v_id));
    if v_before then v_at := v_prev; end if;
    -- A list that is alone takes its column along. One that leaves others
    -- behind gets a new column, named by the web app so that what it drew is
    -- what it gets.
    select l.column_id into v_column from public.lists l where l.id = v_id;
    if exists (select 1 from public.lists m
               where m.column_id = v_column and m.id <> v_id and m.deleted_at is null) then
      v_column := gen_random_uuid();
      if p_arg->>'column_id' is not null and not exists (
        select 1 from public.lists l where l.column_id = (p_arg->>'column_id')::uuid) then
        v_column := (p_arg->>'column_id')::uuid;
      end if;
    end if;
  end if;

  if v_at is not null then
    select l.position into v_prev from public.lists l where l.id = v_ids[v_at];
    select l.position into v_next from public.lists l where l.id = v_ids[v_at + 1];
    v_prev := coalesce(v_prev, v_next - 2);
    v_next := coalesce(v_next, v_prev + 2);
    if (v_prev + v_next) / 2 <= v_prev or (v_prev + v_next) / 2 >= v_next then
      -- No room left between the two: number the others again.
      update public.lists l set position = n.place * 2
      from unnest(v_ids) with ordinality n(id, place)
      where l.id = n.id and l.position is distinct from n.place * 2;
      v_prev := v_at * 2;
      v_next := v_prev + 2;
    end if;
    -- Already standing there: nothing to write and nothing to tell.
    if not exists (
      select 1 from public.board_layout(v_board) a join public.lists l on l.id = a.list_id
      where a.list_id = v_id and a.place = v_at + 1 and l.column_id = v_column) then
      update public.lists set position = (v_prev + v_next) / 2, column_id = v_column where id = v_id;
      if not found then
        perform public.orb_raise(public.mcp_write_code(v_board), public.mcp_write_error(v_board, 'List'), jsonb_build_object('entity', 'list'));
      end if;
    end if;
  end if;

  select string_agg(a.column_number || ':' || a.list_id, ',' order by a.place),
         jsonb_agg(jsonb_build_object('id', a.list_id, 'name', l.name, 'column', a.column_number) order by a.place)
  into v_new, v_layout
  from public.board_layout(v_board) a join public.lists l on l.id = a.list_id;
  if v_new is distinct from v_old then
    perform public.log_event(p_user_id, 'list.moved', 'list', v_id, v_board, null,
                             jsonb_build_object('name', (select l.name from public.lists l where l.id = v_id)));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'list_id', v_id, 'moved', v_new is distinct from v_old, 'lists', v_layout));
end;
$function$;
revoke all on function public.mcp_move_list(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_move_list(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mcp_get_board(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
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
       or not public.mcp_op_ok(p_ws_ops, 'get_board', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'board', (select jsonb_build_object(
          'id', b.id, 'name', b.name, 'description', nullif(b.description, ''),
          'workspace_id', b.workspace_id, 'your_access', public.user_board_access(v_board_id),
          'access_delegation', b.access_delegation, 'retired_at', b.retired_at,
          'your_chat_level', coalesce(public.get_chat_level('board', b.id), 'mentions_team'))
        from public.boards b where b.id = v_board_id),
      'lists', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', l.id, 'name', l.name, 'description', nullif(l.description, ''),
          'open_cards', (select count(*) from public.cards c
                         where c.list_id = l.id and c.resolved_at is null),
          'column', a.column_number, 'resolves_cards', l.resolves_cards
        ) order by a.place)
        from public.board_layout(v_board_id) a join public.lists l on l.id = a.list_id
      ), '[]'::jsonb)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_update_list(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_list_id uuid;
  v_board_id uuid;
  v_name text;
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
  -- workspace and saw the permission error instead.
  if not exists (select 1 from public.lists l where l.id = v_list_id) then
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  select l.board_id into v_board_id from public.lists l where l.id = v_list_id;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_list', (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'name' then
    -- The web writer's cleanText contract: trimmed, never empty.
    v_name := left(btrim(coalesce(p_arg->>'name', '')), 80);
    if nullif(v_name, '') is null then
      perform public.orb_raise('VALIDATION', 'List name cannot be empty');
    end if;
    update public.lists set name = v_name where id = v_list_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list')); end if;
  end if;
  if p_arg ? 'description' then
    update public.lists set description = left(p_arg->>'description', 2000) where id = v_list_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list')); end if;
  end if;
  if p_arg->>'resolves_cards' is not null then
    update public.lists set resolves_cards = (p_arg->>'resolves_cards')::boolean where id = v_list_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list')); end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_list_id) || coalesce((select jsonb_build_object('name', l.name, 'description', l.description, 'resolves_cards', l.resolves_cards) from public.lists l where l.id = v_list_id), '{}'::jsonb));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_move_card(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_card_id  uuid;
  v_board_id uuid;
  v_list_id  uuid;
  v_from_name text;
  v_resolved timestamptz;
  v_pos      double precision;
  v_resolves boolean;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- A guarded move locks the row first, so the `expected` comparison
  -- below and the move are ONE atomic step against a teammate's
  -- concurrent move (#257). Its own statement: a lock only matches rows
  -- the caller may update, so on the read itself it would hide the card
  -- from a viewer, who must still be answered READ_ONLY.
  if p_arg ? 'expected' then
    perform 1 from public.cards c where c.id = v_card_id for update;
  end if;
  select c.board_id, c.list_id, (select l.name from public.lists l where l.id = c.list_id), c.resolved_at
  into v_board_id, v_list_id, v_from_name, v_resolved
  from public.cards c where c.id = v_card_id;
  if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  -- 0059: resolved cards are hidden from the board — they come back
  -- through unresolve_card, not by being moved in place.
  if v_resolved is not null then
    perform public.orb_raise('PRECONDITION', 'this card is resolved — unresolve it first', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'move_card', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- A missing (or invisible) target list says so — not-found has to
  -- win over the board-mismatch check (0054, the convention every op
  -- carries; the app's writer refused with "List not found").
  if not exists (select 1 from public.lists l where l.id = (p_arg->>'list_id')::uuid) then
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = (p_arg->>'list_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'move_card', (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = (p_arg->>'list_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if (select l.board_id from public.lists l where l.id = (p_arg->>'list_id')::uuid) is distinct from v_board_id then
    perform public.orb_raise('VALIDATION', 'the target list belongs to a different board', jsonb_build_object('entity', 'board'));
  end if;

  -- A list that finishes what arrives (ADR-0037). Only arriving counts: a
  -- card moved up or down inside the list stays open. Resolving is a
  -- permission of its own, and a move must not get around it.
  v_resolves := v_list_id is distinct from (p_arg->>'list_id')::uuid
    and (select l.resolves_cards from public.lists l where l.id = (p_arg->>'list_id')::uuid);
  if v_resolves and not public.mcp_op_ok(p_ws_ops, 'resolve_card', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'moving a card to this list resolves it, and this connection may not resolve cards', jsonb_build_object('entity', 'connection'));
  end if;

  -- The offline conflict guard (#257, ADR-0025 amending ADR-0022 point
  -- 2): a queued move never silently overrides a teammate's. The
  -- caller states the list the card was in when they moved it; when
  -- the card has since moved somewhere else — and not already to the
  -- target — the teammate's placement stays and the caller is asked.
  if p_arg ? 'expected' and p_arg->'expected' ? 'list_id' then
    if v_list_id is distinct from (p_arg->'expected'->>'list_id')::uuid
       and v_list_id is distinct from (p_arg->>'list_id')::uuid then
      perform public.orb_raise('CONFLICT',
        'Someone else moved this card to "'
        || coalesce((select l.name from public.lists l where l.id = v_list_id), 'another list')
        || '" while you were offline — it kept their move',
        jsonb_build_object('entity', 'card', 'field', 'list_id'));
    end if;
  end if;

  if p_arg ? 'position' then
    v_pos := (p_arg->>'position')::double precision;
  else
    -- No position given: append at the end of the target list,
    -- atomically — safe for concurrent movers.
    v_pos := public.allocate_card_position((p_arg->>'list_id')::uuid);
  end if;
  if v_pos is null then perform public.orb_raise('VALIDATION', 'position (number) required'); end if;
  update public.cards
  set list_id = (p_arg->>'list_id')::uuid, position = v_pos
  where id = v_card_id;
  if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
  -- Timeline: only when the move reads as one — the app's noise filter
  -- is by NAME (same-list reorders and same-name lists are not a move
  -- worth logging; a name-less row never logs either).
  if v_from_name is not null
     and v_from_name is distinct from (select l.name from public.lists l where l.id = (p_arg->>'list_id')::uuid) then
    perform public.log_event(p_user_id, 'moved', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
      'from', v_from_name,
      'to', (select l.name from public.lists l where l.id = (p_arg->>'list_id')::uuid)
    ));
  end if;
  if v_resolves then
    perform public.resolve_card(v_card_id);
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_card_id, 'list_id', (p_arg->>'list_id')::uuid, 'position', v_pos, 'resolved', v_resolves));

end;
$function$;

CREATE OR REPLACE FUNCTION public.rt_board_broadcast_row()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
          'column_id',   new.column_id,
          'resolves_cards', new.resolves_cards,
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
          'links',       new.links,
          'claim',       new.claim,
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
$function$;

CREATE OR REPLACE FUNCTION public.changes_since_board(p_board_id uuid, p_since_rev bigint, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  where board_id = p_board_id and rev is not null and audience = 'board';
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
    where board_id = p_board_id and rev > p_since_rev and audience = 'board'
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
            'column_id',   l.column_id,
            'resolves_cards', l.resolves_cards,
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
            'links',       c.links,
            'claim',       c.claim,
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
            'created_by',        b.created_by,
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
            'user_id',     public.account_of(cc.author),
            'body',        cc.body,
            'seq',         cc.seq,
            'client_op',   cc.client_op,
            'agent',       cc.agent,
            'connection_name', cc.connection_name,
            'edited_at',   cc.edited_at,
            'created_at',  cc.created_at)
          from public.messages cc where cc.id = r.id and cc.card_id is not null)
        when r.entity = 'message' then (
          select jsonb_build_object(
            'id',           bm.id,
            'board_id',     bm.board_id,
            'workspace_id', bm.workspace_id,
            'user_id',      public.account_of(bm.author),
            'body',         bm.body,
            'seq',          bm.seq,
            'client_op',    bm.client_op,
            'agent',        bm.agent,
            'connection_name', bm.connection_name,
            'edited_at',    bm.edited_at,
            'created_at',   bm.created_at)
          from public.messages bm where bm.id = r.id and bm.card_id is null)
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
      where e.board_id = p_board_id and e.rev > p_since_rev and e.audience = 'board'
      order by e.id
      limit v_limit
    ) r
  ) c;

  return jsonb_build_object('mode', 'changes', 'head_rev', v_head,
                            'changes', v_changes);
end;
$function$;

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
  -- And which connection made them, read here: past the role switch below the
  -- tokens are out of reach.
  perform set_config('orbit.connection',
    coalesce((select t.name from public.api_tokens t where t.id = p_token_id), ''), true);
  if p_user_id is null or not exists (select 1 from public.accounts where id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- A pending account is on its way out (0145): no agent acts for it.
  if exists (select 1 from public.account_deletions d where d.account_id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'this account is scheduled for deletion',
                             jsonb_build_object('entity', 'user'));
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

    when 'get_card' then
      return public.mcp_get_card(p_user_id, p_arg, v_scope, p_ws_ops);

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

    when 'claim_card' then
      return public.mcp_claim_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'claim_next_card' then
      return public.mcp_claim_next_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'release_card' then
      return public.mcp_release_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'add_card_link' then
      return public.mcp_add_card_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_card_link' then
      return public.mcp_remove_card_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'find_cards_by_link' then
      return public.mcp_find_cards_by_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'move_list' then
      return public.mcp_move_list(p_user_id, p_arg, v_scope, p_ws_ops);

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

    when 'change_board_access' then
      return public.mcp_change_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_chat_level' then
      return public.mcp_set_chat_level(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_workspace' then
      return public.mcp_update_workspace(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_member_role' then
      return public.mcp_update_member_role(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'revoke_invite' then
      return public.mcp_revoke_invite(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_team' then
      return public.mcp_delete_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'reinstate_team' then
      return public.mcp_reinstate_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_team_member_role' then
      return public.mcp_set_team_member_role(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_work_hours' then
      return public.mcp_set_work_hours(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'save_status_preset' then
      return public.mcp_save_status_preset(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_status_preset' then
      return public.mcp_delete_status_preset(p_user_id, p_arg, v_scope, p_ws_ops);

    else
      perform public.orb_raise('VALIDATION', 'unknown op', jsonb_build_object('op', p_op));
  end case;
end;
$function$;
