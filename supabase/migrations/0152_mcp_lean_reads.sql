-- MCP answers carry what an agent needs, and open cards by default (#352).
--
-- Reads returned whole rows: get_cards sent every column of every card,
-- resolved ones included, so choosing a card from a list cost an agent
-- thousands of tokens. A list row is now a brief (mcp_card_brief), one card
-- is read in full with get_card, and resolved cards are asked for.
--
-- Only reads change, and no row does. The web app calls none of these.

-- The open/resolved filter every card read shares.
create function public.mcp_card_status(p_arg jsonb)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_status text := coalesce(nullif(p_arg->>'status', ''), 'open');
begin
  if v_status not in ('open', 'resolved', 'all') then
    perform public.orb_raise('VALIDATION', 'status must be one of open, resolved, all', jsonb_build_object('entity', 'card'));
  end if;
  return v_status;
end;
$$;

-- A card as a list shows it. Names, not ids: get_card has the ids. It takes
-- the id, because a function of the row would become a column of the API.
create function public.mcp_card_brief(p_card_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'id', c.id,
    'number', c.number,
    'title', c.title,
    'list_id', c.list_id,
    'list', (select l.name from public.lists l where l.id = c.list_id),
    'position', c.position,
    'priority', c.priority,
    'assignees', coalesce((
      select jsonb_agg(t.name order by t.name)
      from public.card_assignees ca join public.teams t on t.id = ca.team_id
      where ca.card_id = c.id), '[]'::jsonb),
    'tags', coalesce((
      select jsonb_agg(t.name order by t.name)
      from public.card_tags ct join public.tags t on t.id = ct.tag_id
      where ct.card_id = c.id), '[]'::jsonb),
    'comments', (select count(*) from public.messages m
                 where m.card_id = c.id and m.deleted_at is null),
    'resolved_at', c.resolved_at)
  from public.cards c where c.id = p_card_id
$$;

-- A long text cut to the part that matched, so a page of hits stays small.
create function public.mcp_excerpt(p_body text, p_query text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when length(p_body) <= 300 then p_body
    else case when s.at > 1 then '…' else '' end
      || substr(p_body, s.at, 300)
      || case when s.at + 300 <= length(p_body) then '…' else '' end
  end
  from (select greatest(1, position(lower(coalesce(p_query, '')) in lower(p_body)) - 80) as at) s
$$;

revoke all on function public.mcp_card_status(jsonb) from public, anon;
revoke all on function public.mcp_card_brief(uuid) from public, anon;
revoke all on function public.mcp_excerpt(text, text) from public, anon;
grant execute on function public.mcp_card_status(jsonb) to authenticated, service_role;
grant execute on function public.mcp_card_brief(uuid) to authenticated, service_role;
grant execute on function public.mcp_excerpt(text, text) to authenticated, service_role;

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
          'access_delegation', b.access_delegation, 'retired_at', b.retired_at)
        from public.boards b where b.id = v_board_id),
      'lists', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', l.id, 'name', l.name, 'description', nullif(l.description, ''),
          'open_cards', (select count(*) from public.cards c
                         where c.list_id = l.id and c.resolved_at is null)
        ) order by l.position)
        from public.lists l where l.board_id = v_board_id
      ), '[]'::jsonb)
    )
  );
end;
$function$;

-- One list, or a whole board in list order. The cursor is
-- 'position|card id|list position': the list leads the order, and a cursor
-- from before this migration (no third part) can only be one list's.
create or replace function public.mcp_get_cards(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_list_id  uuid := nullif(p_arg->>'list_id', '')::uuid;
  v_board_id uuid := nullif(p_arg->>'board_id', '')::uuid;
  v_status   text := public.mcp_card_status(p_arg);
  v_full     boolean := coalesce((p_arg->>'include_description')::boolean, false);
  v_limit    int := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_ws       uuid;
  v_cur      text := nullif(p_arg->>'cursor', '');
  v_cur_id   uuid := public.mcp_cursor_id(v_cur);
  v_cur_pos  double precision := public.mcp_cursor_num(v_cur);
  v_cur_list double precision;
  v_rows     jsonb;
  v_next     text;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if (v_list_id is null) = (v_board_id is null) then
    perform public.orb_raise('VALIDATION', 'pass list_id or board_id, one of the two', jsonb_build_object('entity', 'card'));
  end if;
  if v_list_id is not null then
    select l.board_id into v_board_id from public.lists l where l.id = v_list_id;
    if v_board_id is null then
      perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
    end if;
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if v_ws is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'get_cards', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if v_cur is not null then
    begin
      v_cur_list := nullif(split_part(v_cur, '|', 3), '')::double precision;
    exception when others then
      v_cur_id := null;
    end;
    if v_cur_id is null or v_cur_pos is null or (v_cur_list is null and v_list_id is null) then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end if;
  end if;

  -- One extra row decides whether there is a next page, and names it.
  -- A deleted list is invisible here but keeps its resolved cards: last.
  with page as (
    select c.id, c.description, c.position as pos, l.pos as list_pos,
           row_number() over (order by l.pos, c.position, c.id) as n
    from public.cards c
    cross join lateral (
      select coalesce((select x.position from public.lists x where x.id = c.list_id),
                      'infinity'::double precision) as pos
    ) l
    where c.board_id = v_board_id
      and (v_list_id is null or c.list_id = v_list_id)
      and (v_status = 'all' or (c.resolved_at is null) = (v_status = 'open'))
      and (v_cur is null
           or (l.pos, c.position, c.id) >= (coalesce(v_cur_list, l.pos), v_cur_pos, v_cur_id))
    order by l.pos, c.position, c.id
    limit v_limit + 1
  )
  select coalesce(jsonb_agg(
           public.mcp_card_brief(p.id)
             || case when v_full then jsonb_build_object('description', p.description) else '{}'::jsonb end
           order by p.n) filter (where p.n <= v_limit), '[]'::jsonb),
         max(p.pos::text || '|' || p.id::text || '|' || p.list_pos::text) filter (where p.n > v_limit)
    into v_rows, v_next
  from page p;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', v_rows, 'next_cursor', v_next));
end;
$function$;

-- One card in full, by id or by board and number. Reading a list of cards
-- and reading one are the same permission, so it answers to get_cards.
create function public.mcp_get_card(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_card  public.cards;
  v_board public.boards;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if p_arg ? 'card_id' then
    select * into v_card from public.cards c where c.id = (p_arg->>'card_id')::uuid;
  elsif p_arg ? 'board_id' and p_arg ? 'number' then
    select * into v_card from public.cards c
    where c.board_id = (p_arg->>'board_id')::uuid and c.number = (p_arg->>'number')::int;
  else
    perform public.orb_raise('VALIDATION', 'pass card_id, or board_id and number', jsonb_build_object('entity', 'card'));
  end if;
  if v_card.id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select * into v_board from public.boards b where b.id = v_card.board_id;
  if not public.mcp_scope_ok(p_scope, v_board.workspace_id)
     or not public.mcp_op_ok(p_ws_ops, 'get_cards', v_board.workspace_id) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object('ok', true, 'data', public.mcp_card_brief(v_card.id) || jsonb_build_object(
    'description', nullif(v_card.description, ''),
    'board_id', v_board.id,
    'board_name', v_board.name,
    'your_access', public.user_board_access(v_board.id),
    'assignees', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name)
      from public.card_assignees ca join public.teams t on t.id = ca.team_id
      where ca.card_id = v_card.id), '[]'::jsonb),
    'tags', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name)
      from public.card_tags ct join public.tags t on t.id = ct.tag_id
      where ct.card_id = v_card.id), '[]'::jsonb),
    'created_by_name', (select t.name from public.teams t where t.id = v_card.created_by),
    'created_at', v_card.created_at,
    'updated_at', v_card.updated_at,
    'resolved_by_name', (select t.name from public.teams t where t.id = v_card.resolved_by)));
end;
$function$;
revoke all on function public.mcp_get_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_get_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.mcp_list_comments(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_card_id uuid;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
  -- 1 reads forward from the oldest, -1 back from the newest.
  v_dir int := case coalesce(nullif(p_arg->>'order', ''), 'oldest') when 'oldest' then 1 when 'newest' then -1 end;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_card_id := (p_arg->>'card_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.cards c where c.id = v_card_id) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id))
       or not public.mcp_op_ok(p_ws_ops, 'list_comments', (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if v_dir is null then
    perform public.orb_raise('VALIDATION', 'order must be oldest or newest');
  end if;
  v_cur := nullif(p_arg->>'cursor', '');      v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_int(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'body', p.body, 'author_id', p.author, 'seq', p.seq,
        'created_at', p.created_at,
        'author_name', (select t.name from public.teams t where t.id = p.author),
        'edited', nullif(p.edited_at is not null, false), 'agent', nullif(p.agent, false)
      ) order by p.seq * v_dir, p.id)
      from (
        select cm.id, cm.body, cm.author, cm.seq, cm.edited_at, cm.created_at, cm.agent
        from public.messages cm
        where cm.card_id = v_card_id
          and cm.deleted_at is null
          and (v_cur_key is null or (cm.seq * v_dir, cm.id) >= (v_cur_key::bigint * v_dir, v_cur_id))
        order by cm.seq * v_dir, cm.id
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select cm.seq::text || '|' || cm.id::text
      from public.messages cm
      where cm.card_id = v_card_id
        and cm.deleted_at is null
        and (v_cur_key is null or (cm.seq * v_dir, cm.id) >= (v_cur_key::bigint * v_dir, v_cur_id))
      order by cm.seq * v_dir, cm.id
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_list_board_messages(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
  -- 1 reads forward from the oldest, -1 back from the newest.
  v_dir int := case coalesce(nullif(p_arg->>'order', ''), 'oldest') when 'oldest' then 1 when 'newest' then -1 end;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_board_id := (p_arg->>'board_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'list_board_messages', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if v_dir is null then
    perform public.orb_raise('VALIDATION', 'order must be oldest or newest');
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_int(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'author_id', p.author, 'body', p.body, 'seq', p.seq,
        'created_at', p.created_at,
        'author_name', (select t.name from public.teams t where t.id = p.author),
        'edited', nullif(p.edited_at is not null, false), 'agent', nullif(p.agent, false)
      ) order by p.seq * v_dir, p.id)
      from (
        select m.id, m.author, m.body, m.seq, m.edited_at, m.created_at, m.agent
        from public.messages m
        where m.board_id = v_board_id and m.card_id is null
          and m.deleted_at is null
          and (v_cur_key is null or (m.seq * v_dir, m.id) >= (v_cur_key::bigint * v_dir, v_cur_id))
        order by m.seq * v_dir, m.id
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select m.seq::text || '|' || m.id::text
      from public.messages m
      where m.board_id = v_board_id and m.card_id is null
        and m.deleted_at is null
        and (v_cur_key is null or (m.seq * v_dir, m.id) >= (v_cur_key::bigint * v_dir, v_cur_id))
      order by m.seq * v_dir, m.id
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_search(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_query text;
  v_type text;
  v_author uuid;
  v_team uuid;
  v_tag uuid;
  v_board_id uuid;
  v_status text := public.mcp_card_status(p_arg);
  v_needle text;     -- the query as typed, for the excerpt
  v_assignee uuid;   -- a person or a group
  v_assignee_account uuid;  -- that person, to include their groups
  v_from timestamptz;
  v_to timestamptz;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
  v_page jsonb;
  -- card-number lookup (card #237)
  v_n int;         -- the number the query names; null = a text query
  v_cur_rank int;  -- the cursor's rank block: 0 = exact number matches
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  -- Parse and normalize the filters.
  v_query := nullif(btrim(coalesce(p_arg->>'query', '')), '');
  -- A bare integer or #N is a card-number lookup (card #237): the number
  -- matches the cards carrying it — ranked first below — while the
  -- canonical digits remain the text pattern, so titles, bodies and
  -- board names containing them still match, and #004 and 4 search alike.
  -- Past the int4 column no card can carry the value, so it stays text.
  v_n := null;
  if v_query ~ '^#?[0-9]+$' then
    begin
      v_n := regexp_replace(v_query, '^#', '')::int;
    exception when numeric_value_out_of_range then
      v_n := null;
    end;
  end if;
  if v_n is not null then
    v_query := v_n::text;
  end if;
  v_needle := v_query;
  v_query := case when v_query is null then null
                  else replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') end;
  v_type   := nullif(p_arg->>'type', '');
  if v_type is not null and v_type not in ('card', 'comment', 'message', 'board', 'all') then
    perform public.orb_raise('VALIDATION', 'type must be one of card, comment, message, board, all', jsonb_build_object('entity', 'board'));
  end if;
  v_author := nullif(p_arg->>'author_id', '')::uuid;
  v_team   := nullif(p_arg->>'team_id', '')::uuid;
  v_tag    := nullif(p_arg->>'tag_id', '')::uuid;
  v_board_id := nullif(p_arg->>'board_id', '')::uuid;
  if p_arg->>'assignee' = 'me' then
    v_assignee_account := p_user_id;
  elsif nullif(p_arg->>'assignee', '') is not null then
    begin
      v_assignee := (p_arg->>'assignee')::uuid;
    exception when others then
      perform public.orb_raise('VALIDATION', 'assignee must be "me", a person_id or a group id', jsonb_build_object('entity', 'card'));
    end;
    v_assignee_account := public.account_of(v_assignee);
  end if;
  begin
    v_from := nullif(p_arg->>'from', '')::timestamptz;
    v_to   := nullif(p_arg->>'to', '')::timestamptz;
  exception when others then
    perform public.orb_raise('VALIDATION', 'invalid from/to — use ISO 8601 dates');
  end;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  -- Number-query cursors carry the rank as a third segment: page 2 must
  -- neither drop text matches whose created_at sorts before the number
  -- block nor resurface number rows page 1 already returned, and a
  -- cursor without the block cannot say which side of the boundary it
  -- sits on — so it is rejected, not guessed. Text queries rank every
  -- row alike and keep the classic two-segment cursor (rank a constant
  -- 0).
  if v_cur is not null then
    begin
      v_cur_rank := nullif(split_part(v_cur, '|', 3), '')::int;
    exception when others then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end;
    if v_n is not null and coalesce(v_cur_rank, -1) not in (0, 1) then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end if;
  end if;
  if v_n is null then
    v_cur_rank := 0;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
             'type', p.type, 'id', p.id, 'number', p.number, 'title', p.title,
             'card_id', case when p.type = 'comment' then p.card_id end,
             'list', (select l.name from public.lists l where l.id = p.list_id),
             'board_id', p.board_id, 'board_name', p.board_name,
             'body', public.mcp_excerpt(p.body, v_needle),
             'author_id', p.author_id,
             'author_name', (select t.name from public.teams t where t.id = p.author_id),
             'priority', p.priority, 'resolved_at', p.resolved_at, 'created_at', p.created_at)
             -- exact number matches first (card #237), then the rest newest
             order by (case when v_n is null or p.type = 'card' and p.number = v_n then 0 else 1 end),
                      p.created_at desc, p.id desc), '[]'::jsonb) into v_page
  from (
    select * from (
      -- cards
      select 'card' as type, c.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, null::text as body,
             c.created_by as author_id, c.priority, c.created_at,
             c.id as card_id, c.list_id, c.resolved_at
      from public.cards c
      where (v_type is null or v_type = 'all' or v_type = 'card')
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null
             or (v_n is not null and c.number = v_n)
             or c.title ilike '%' || v_query || '%'
             or c.description ilike '%' || v_query || '%')
        and (v_author is null or c.created_by = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = public.account_of(c.created_by)))
        and (v_tag is null or exists (
               select 1 from public.card_tags ct where ct.card_id = c.id and ct.tag_id = v_tag))
        and (nullif(p_arg->>'priority', '') is null or c.priority = p_arg->>'priority')
        -- a card asked for by number is found whatever its state
        and (v_status = 'all' or (c.resolved_at is null) = (v_status = 'open')
             or (v_n is not null and c.number = v_n))
        and ((v_assignee is null and v_assignee_account is null) or exists (
               select 1 from public.card_assignees ca
               where ca.card_id = c.id
                 and (ca.team_id = v_assignee or exists (
                        select 1 from public.team_members tm
                        where tm.team_id = ca.team_id and tm.user_id = v_assignee_account))))
        and (v_from is null or c.created_at >= v_from)
        and (v_to is null or c.created_at <= v_to)
      union all
      -- card comments
      select 'comment' as type, cm.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, cm.body as body,
             cm.author as author_id, null::text as priority, cm.created_at,
             c.id as card_id, c.list_id, c.resolved_at
      from public.messages cm
      join public.cards c on c.id = cm.card_id
      where cm.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'comment')
        and (v_status = 'all' or (c.resolved_at is null) = (v_status = 'open'))
        and v_assignee is null and v_assignee_account is null
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null or cm.body ilike '%' || v_query || '%')
        and (v_author is null or cm.author = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = public.account_of(cm.author)))
        and (v_from is null or cm.created_at >= v_from)
        and (v_to is null or cm.created_at <= v_to)
      union all
      -- board messages
      select 'message' as type, m.id, m.board_id, null::int as number,
             (select b.name from public.boards b where b.id = m.board_id) as board_name,
             null::text as title, m.body as body,
             m.author as author_id, null::text as priority, m.created_at,
             null::uuid as card_id, null::uuid as list_id, null::timestamptz as resolved_at
      from public.messages m
      where m.deleted_at is null and m.card_id is null
        and exists (select 1 from public.boards sb where sb.id = m.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'message')
        and v_assignee is null and v_assignee_account is null
        and (v_board_id is null or m.board_id = v_board_id)
        and (v_query is null or m.body ilike '%' || v_query || '%')
        and (v_author is null or m.author = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = public.account_of(m.author)))
        and (v_from is null or m.created_at >= v_from)
        and (v_to is null or m.created_at <= v_to)
      union all
      -- boards by name
      select 'board' as type, b.id, b.id as board_id, null::int as number,
             b.name as board_name,
             null::text as title, null::text as body,
             b.created_by as author_id, null::text as priority, b.updated_at as created_at,
             null::uuid as card_id, null::uuid as list_id, null::timestamptz as resolved_at
      from public.boards b
      where (v_type is null or v_type = 'all' or v_type = 'board')
        and v_assignee is null and v_assignee_account is null
        and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', b.workspace_id)
        and (v_board_id is null or b.id = v_board_id)
        and (v_query is null or b.name ilike '%' || v_query || '%')
        and (v_author is null or b.created_by = v_author)
        and (v_from is null or b.updated_at >= v_from)
        and (v_to is null or b.updated_at <= v_to)
    ) u
    where (v_cur_key is null
           -- keyset across the rank boundary: rows in a later block, or
           -- rows in the cursor's block that sort after the cursor row
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) > v_cur_rank
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) = v_cur_rank
              and (u.created_at, u.id) <= (v_cur_key::timestamptz, v_cur_id))
    order by (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end),
             u.created_at desc, u.id desc
    limit v_limit + 1
  ) p;
  -- One extra row was fetched: it only decides whether there is a
  -- next page (and seeds the cursor); it is not returned.
  if jsonb_array_length(v_page) > v_limit then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'items', (select jsonb_agg(t.x order by t.i)
                from jsonb_array_elements(v_page) with ordinality as t(x, i)
                where t.i <= v_limit),
      'next_cursor', (v_page -> v_limit ->> 'created_at') || '|' || (v_page -> v_limit ->> 'id')
        -- number queries append the rank segment (see the cursor parse)
        || case when v_n is null then ''
                else '|' || (case when (v_page -> v_limit ->> 'type') = 'card'
                                       and coalesce((v_page -> v_limit ->> 'number')::int, -1) = v_n
                                  then '0' else '1' end)
                end
    ));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', v_page, 'next_cursor', null));

end;
$function$;

-- The number is how people name a card, so a new one says its own.
CREATE OR REPLACE FUNCTION public.mcp_create_card(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_list_id  uuid;
  v_board_id uuid;
  v_pos      double precision;
  v_new_id   uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_list_id := (p_arg->>'list_id')::uuid;
  select l.board_id into v_board_id from public.lists l where l.id = v_list_id;
  if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list')); end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'create_card', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;

  -- View-only members get a precise error instead of an RLS crash.
  if public.user_board_access(v_board_id) = 'view' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card'));
  end if;

  -- Idempotent create (#144): this client_op already minted a card for
  -- this user — the create is a RETRY (offline queue replay, a lost
  -- ACK). Answer with the existing row, wherever it has moved since; no
  -- second write, no second 'created' event. RLS scopes the read to the
  -- caller's visible cards and created_by pins it to their own.
  if p_arg ? 'client_op' and nullif(p_arg->>'client_op', '') is not null then
    select c.id into v_new_id
    from public.cards c
    where c.client_op = (p_arg->>'client_op')::uuid
      and c.created_by = public.person_of((select b.workspace_id from public.boards b where b.id = c.board_id), p_user_id)
    limit 1;
    if v_new_id is not null then
      return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'card_id', v_new_id, 'number', (select c.number from public.cards c where c.id = v_new_id)));
    end if;
  end if;

  -- Atomic append: concurrent creators serialize on the list_seq row,
  -- so parallel calls can never land on the same position — and the
  -- allocation rides this call's transaction (a failed insert rolls
  -- the sequence back with it, no gaps).
  v_pos := public.allocate_card_position(v_list_id);
  if p_arg ? 'priority' and nullif(p_arg->>'priority', '') is not null
     and p_arg->>'priority' not in ('low', 'medium', 'high', 'urgent') then
    perform public.orb_raise('VALIDATION', 'priority must be one of low, medium, high, urgent (or empty)');
  end if;
  insert into public.cards (board_id, list_id, title, description, position, priority, created_by, client_op)
  values (v_board_id, v_list_id, left(coalesce(p_arg->>'title', 'Untitled'), 200),
          left(coalesce(p_arg->>'description', ''), 8000), v_pos,
          nullif(p_arg->>'priority', ''), p_user_id,
          -- The web's provisional-create identity stamp (0012): the
          -- sync engine's echo retires the op by it.
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  -- The race the fast path cannot see: two sends of the same client_op
  -- in flight at once (a crashed drainer's replacement tab). The
  -- partial unique index collapses them into one row; the loser reads
  -- the winner's id back out below.
  on conflict (client_op) where client_op is not null do nothing
  returning id into v_new_id;
  if v_new_id is not null then
    -- (the 'created' card event right below IS the log row — activity's duplicate is gone)
    perform public.log_event(p_user_id, 'created', 'card', v_new_id, v_board_id, v_new_id,
            jsonb_build_object('title', left(coalesce(p_arg->>'title', 'Untitled'), 200),
                               'list', (select l.name from public.lists l where l.id = v_list_id)));
  else
    -- Lost the ON CONFLICT race: the row exists now — hand it back
    -- exactly like the fast path does.
    select c.id into v_new_id
    from public.cards c
    where c.client_op = (p_arg->>'client_op')::uuid
      and c.created_by = public.person_of((select b.workspace_id from public.boards b where b.id = c.board_id), p_user_id)
    limit 1;
    if v_new_id is null then
      perform public.orb_raise('CONFLICT', 'that client_op is already in use');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'card_id', v_new_id, 'number', (select c.number from public.cards c where c.id = v_new_id)));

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
