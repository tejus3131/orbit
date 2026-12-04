-- 0096: search finds a card by its number (card #237). A bare integer or
-- #N is a card-number lookup: the cards carrying that number rank first
-- (numbers are unique per workspace, 0023, so every workspace the caller
-- can see can own one — all of them are returned), then the usual text
-- matches, whose pattern is the digits, so a title containing them still
-- shows. Mirrors the web's searchCards (src/lib/search-query.ts); RLS
-- stays the only gate.
--
-- Only mcp_search changes. The number block needs its own cursor segment
-- (<created_at>|<id>|<rank>, number queries only): keyset pagination on
-- (created_at, id) alone would drop every text match whose created_at
-- sorts before the number block once a page boundary falls inside it.

create or replace function public.mcp_search(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_query text;
  v_type text;
  v_author uuid;
  v_team uuid;
  v_tag uuid;
  v_board_id uuid;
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
    raise exception 'unknown user';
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
  v_query := case when v_query is null then null
                  else replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') end;
  v_type   := nullif(p_arg->>'type', '');
  if v_type is not null and v_type not in ('card', 'comment', 'message', 'board', 'all') then
    raise exception 'type must be one of card, comment, message, board, all';
  end if;
  v_author := nullif(p_arg->>'author_id', '')::uuid;
  v_team   := nullif(p_arg->>'team_id', '')::uuid;
  v_tag    := nullif(p_arg->>'tag_id', '')::uuid;
  v_board_id := nullif(p_arg->>'board_id', '')::uuid;
  begin
    v_from := nullif(p_arg->>'from', '')::timestamptz;
    v_to   := nullif(p_arg->>'to', '')::timestamptz;
  exception when others then
    raise exception 'invalid from/to — use ISO 8601 dates';
  end;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    raise exception 'malformed cursor';
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    raise exception 'malformed cursor';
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
      raise exception 'malformed cursor';
    end;
    if v_n is not null and coalesce(v_cur_rank, -1) not in (0, 1) then
      raise exception 'malformed cursor';
    end if;
  end if;
  if v_n is null then
    v_cur_rank := 0;
  end if;
  select coalesce(jsonb_agg(to_jsonb(p)
             -- exact number matches first (card #237), then the rest newest
             order by (case when v_n is null or p.type = 'card' and p.number = v_n then 0 else 1 end),
                      p.created_at desc, p.id desc), '[]'::jsonb) into v_page
  from (
    select * from (
      -- cards
      select 'card' as type, c.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, null::text as body,
             c.created_by as author_id, c.priority, c.created_at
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
               where tm.team_id = v_team and tm.user_id = c.created_by))
        and (v_tag is null or exists (
               select 1 from public.card_tags ct where ct.card_id = c.id and ct.tag_id = v_tag))
        and (nullif(p_arg->>'priority', '') is null or c.priority = p_arg->>'priority')
        and (v_from is null or c.created_at >= v_from)
        and (v_to is null or c.created_at <= v_to)
      union all
      -- card comments
      select 'comment' as type, cm.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, cm.body as body,
             cm.user_id as author_id, null::text as priority, cm.created_at
      from public.card_comments cm
      join public.cards c on c.id = cm.card_id
      where cm.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'comment')
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null or cm.body ilike '%' || v_query || '%')
        and (v_author is null or cm.user_id = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = cm.user_id))
        and (v_from is null or cm.created_at >= v_from)
        and (v_to is null or cm.created_at <= v_to)
      union all
      -- board messages
      select 'message' as type, m.id, m.board_id, null::int as number,
             (select b.name from public.boards b where b.id = m.board_id) as board_name,
             null::text as title, m.body as body,
             m.user_id as author_id, null::text as priority, m.created_at
      from public.board_messages m
      where m.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = m.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'message')
        and (v_board_id is null or m.board_id = v_board_id)
        and (v_query is null or m.body ilike '%' || v_query || '%')
        and (v_author is null or m.user_id = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = m.user_id))
        and (v_from is null or m.created_at >= v_from)
        and (v_to is null or m.created_at <= v_to)
      union all
      -- boards by name
      select 'board' as type, b.id, b.id as board_id, null::int as number,
             b.name as board_name,
             null::text as title, null::text as body,
             b.owner_id as author_id, null::text as priority, b.updated_at as created_at
      from public.boards b
      where (v_type is null or v_type = 'all' or v_type = 'board')
        and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', b.workspace_id)
        and (v_board_id is null or b.id = v_board_id)
        and (v_query is null or b.name ilike '%' || v_query || '%')
        and (v_author is null or b.owner_id = v_author)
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

-- ── boards ──────────────────────────────────────────────────────────
end;
$function$;
