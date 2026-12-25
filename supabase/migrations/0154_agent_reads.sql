-- What agents need to see at a glance: fresher card briefs, which connection
-- wrote something, and tags on create_card.
--
-- 1. A card brief says when the card last changed (updated_at counts comments,
--    tags, assignees and every other timeline entry, not only the card's own
--    row) and carries the first line of its last comment. get_cards takes
--    updated_since and description_chars.
-- 2. Messages and events keep the name of the connection that made them, so
--    several agents acting for one person can be told apart. It is a snapshot:
--    renaming or revoking a connection does not rewrite history. Rows from
--    before this migration have none.
-- 3. create_card takes tag_ids, in the same transaction.
--
-- Only adds nullable columns; no existing row changes.

alter table public.messages add column connection_name text;
alter table public.events add column connection_name text;

-- Only the dispatcher knows the connection. Whatever a caller sends in the
-- column itself is dropped: a person's own insert must not pass for an agent's.
create function public.orbit_stamp_connection()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.connection_name := case
    when coalesce(current_setting('orbit.agent', true), '') = 'true'
    then nullif(current_setting('orbit.connection', true), '')
  end;
  return new;
end;
$$;
revoke all on function public.orbit_stamp_connection() from public, anon, authenticated;
create trigger messages_connection
  before insert on public.messages
  for each row execute function public.orbit_stamp_connection();
create trigger events_connection
  before insert on public.events
  for each row execute function public.orbit_stamp_connection();

-- When anything about a card last changed, comments included.
create function public.mcp_card_updated_at(p_card_id uuid)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select greatest(
    c.updated_at,
    (select max(greatest(m.created_at, m.edited_at, m.deleted_at)) from public.messages m where m.card_id = c.id),
    (select max(e.created_at) from public.events e where e.card_id = c.id and e.audience = 'board'))
  from public.cards c where c.id = p_card_id
$$;
revoke all on function public.mcp_card_updated_at(uuid) from public, anon;
grant execute on function public.mcp_card_updated_at(uuid) to authenticated, service_role;


CREATE OR REPLACE FUNCTION public.mcp_card_brief(p_card_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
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
    'resolved_at', c.resolved_at,
    'updated_at', public.mcp_card_updated_at(c.id),
    'last_comment_at', last.created_at,
    'last_comment', last.line)
  from public.cards c
  left join lateral (
    -- Its first line, cut: enough to see what happened, not to act on.
    select m.created_at, left(split_part(btrim(m.body, E' \t\r\n'), E'\n', 1), 200) as line
    from public.messages m
    where m.card_id = c.id and m.deleted_at is null
    order by m.seq desc
    limit 1
  ) last on true
  where c.id = p_card_id
$function$;

CREATE OR REPLACE FUNCTION public.mcp_get_cards(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_list_id  uuid := nullif(p_arg->>'list_id', '')::uuid;
  v_board_id uuid := nullif(p_arg->>'board_id', '')::uuid;
  v_status   text := public.mcp_card_status(p_arg);
  v_full     boolean := coalesce((p_arg->>'include_description')::boolean, false);
  v_chars    int := nullif(p_arg->>'description_chars', '')::int;
  v_since    timestamptz;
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
  begin
    v_since := nullif(p_arg->>'updated_since', '')::timestamptz;
  exception when others then
    perform public.orb_raise('VALIDATION', 'updated_since must be an ISO 8601 time');
  end;
  if v_chars is not null and v_chars < 1 then
    perform public.orb_raise('VALIDATION', 'description_chars must be 1 or more');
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
      and (v_since is null or public.mcp_card_updated_at(c.id) >= v_since)
      and (v_cur is null
           or (l.pos, c.position, c.id) >= (coalesce(v_cur_list, l.pos), v_cur_pos, v_cur_id))
    order by l.pos, c.position, c.id
    limit v_limit + 1
  )
  select coalesce(jsonb_agg(
           public.mcp_card_brief(p.id)
             || case
                  when v_chars is not null then jsonb_build_object('description',
                    left(p.description, v_chars) || case when length(p.description) > v_chars then '…' else '' end)
                  when v_full then jsonb_build_object('description', p.description)
                  else '{}'::jsonb end
           order by p.n) filter (where p.n <= v_limit), '[]'::jsonb),
         max(p.pos::text || '|' || p.id::text || '|' || p.list_pos::text) filter (where p.n > v_limit)
    into v_rows, v_next
  from page p;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', v_rows, 'next_cursor', v_next));
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_get_card(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
    'resolved_by_name', (select t.name from public.teams t where t.id = v_card.resolved_by)));
end;
$function$;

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
        'edited', nullif(p.edited_at is not null, false), 'agent', nullif(p.agent, false),
        'connection_name', p.connection_name
      ) order by p.seq * v_dir, p.id)
      from (
        select cm.id, cm.body, cm.author, cm.seq, cm.edited_at, cm.created_at, cm.agent, cm.connection_name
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
        'edited', nullif(p.edited_at is not null, false), 'agent', nullif(p.agent, false),
        'connection_name', p.connection_name
      ) order by p.seq * v_dir, p.id)
      from (
        select m.id, m.author, m.body, m.seq, m.edited_at, m.created_at, m.agent, m.connection_name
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

CREATE OR REPLACE FUNCTION public.mcp_get_card_events(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_card_id uuid;
  v_cur text;
  v_cur_key text;
  v_limit int;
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
  -- The card's activity timeline: created, renamed, priority changes,
  -- description edits, list moves, assignee changes. Oldest first.
  -- ADR-4: reads the events log; the id cursor is the bigint identity
  -- (monotonic — created_at alone cannot order a same-second burst).
  v_card_id := (p_arg->>'card_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.cards c where c.id = v_card_id) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id))
       or not public.mcp_op_ok(p_ws_ops, 'get_card_events', (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  if v_cur is not null and public.mcp_cursor_int(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_int(v_cur);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'detail', p.detail,
        'actor_id', p.actor_id,
        'actor_name', (select t.name from public.teams t where t.id = p.actor_id),
        'created_at', p.created_at, 'agent', p.agent,
        'connection_name', p.connection_name
      ) order by p.id)
      from (
        select e.id, e.kind, e.detail, e.actor_id, e.created_at, e.agent, e.connection_name
        from public.events e
        where e.card_id = v_card_id and e.audience = 'board'
          and (v_cur_key is null or e.id > v_cur_key::bigint)
        order by e.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      -- id leads: mcp_cursor_int parses the FIRST pipe part, and the
      -- id alone is the cursor (monotonic identity).
      select e.id::text || '|' || e.created_at::text
      from public.events e
      where e.card_id = v_card_id and e.audience = 'board'
        and (v_cur_key is null or e.id > v_cur_key::bigint)
      order by e.id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

-- The live rows and the catch-up read carry the name too.

CREATE OR REPLACE FUNCTION public.rt_board_broadcast_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board  uuid;
  v_card   uuid;
  v_rev    bigint;
  v_topic  text;
  v_op     text;
  v_row    jsonb;
begin
  v_board := coalesce(new.board_id, old.board_id);
  v_card := coalesce(new.card_id, old.card_id);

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

  if tg_op = 'DELETE' then
    v_op := 'delete';
  elsif new.deleted_at is not null and old.deleted_at is null then
    v_op := 'delete';
  elsif new.deleted_at is not null then
    return null;
  else
    v_op := lower(tg_op);
    v_row := jsonb_build_object(
      'id',           new.id,
      'board_id',     new.board_id,
      'workspace_id', new.workspace_id,
      'user_id',      public.account_of(new.author),
      'body',         new.body,
      'seq',          new.seq,
      'client_op',    new.client_op,
      'agent',        new.agent,
      'connection_name', new.connection_name,
      'edited_at',    new.edited_at,
      'created_at',   new.created_at
    ) || case when v_card is null then '{}'::jsonb
              else jsonb_build_object('card_id', v_card) end;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', case when v_card is null then 'board_message' else 'card_comment' end,
                         'id', coalesce(new.id, old.id),
                         'op', v_op, 'rev', v_rev)
        || case when v_row is null then '{}'::jsonb
                else jsonb_build_object('row', v_row) end,
      v_op, v_topic, true);
  exception when others then
    null; -- the write stands even when the send fails
  end;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rt_board_broadcast_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board  uuid;
  v_rev    bigint;
  v_topic  text;
begin
  -- Only board history rides the board topic.
  if new.audience <> 'board' then
    return null;
  end if;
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
          'connection_name', new.connection_name,
          'created_at',  new.created_at
        )),
      'insert', v_topic, true);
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
  v_tags     uuid[];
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

  -- Tags are the workspace's own. Unlike update_card's replace, a wrong one
  -- refuses the whole call: a card must not appear without the tag that was
  -- meant to route it.
  if jsonb_typeof(p_arg->'tag_ids') = 'array' then
    select coalesce(array_agg(distinct t.id), '{}') into v_tags
    from jsonb_array_elements_text(p_arg->'tag_ids') x
    join public.tags t on t.id::text = lower(x)
      and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id);
    if cardinality(v_tags) <> (select count(distinct lower(x)) from jsonb_array_elements_text(p_arg->'tag_ids') x) then
      perform public.orb_raise('VALIDATION', 'tag_ids holds a tag this workspace does not have (see list_tags)', jsonb_build_object('entity', 'tag'));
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
    if cardinality(v_tags) > 0 then
      insert into public.card_tags (card_id, tag_id) select v_new_id, unnest(v_tags);
      perform public.log_event(p_user_id, 'tags', 'card', v_new_id, v_board_id, v_new_id, jsonb_build_object(
        'added', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.id)
                  from public.tags t where t.id = any (v_tags)),
        'removed', '[]'::jsonb));
    end if;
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
