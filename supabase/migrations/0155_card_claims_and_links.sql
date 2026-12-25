-- Two agents never work the same card, and a card is found by its links.
--
-- 1. Claims. cards.claim says who is working on a card and until when. One
--    UPDATE takes it, so two runs that try together get one winner. An expired
--    claim counts as none: no job cleans up after a crashed run.
-- 2. Links. cards.links holds the card's links in the order they were added.
--    Each keeps a normalised key, so the same pull request is found whichever
--    of its addresses was pasted, and it stands on one open card of a board.
--
-- Both live on the card row: they reach the board, its live updates, the
-- catch-up and the offline copy the way a title does. Existing cards get no
-- links and no claim.

-- ── links ───────────────────────────────────────────────────────────────

-- What makes two links the same. Null: not a web address.
create function public.card_link_key(p_url text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_parts text[] := regexp_match(btrim(p_url), '^(https?)://([^\s/?#@]+)([/?#][^\s]*)?$', 'i');
  v_host  text;
  v_rest  text;
  v_gh    text[];
begin
  if v_parts is null or length(p_url) > 2000 then
    return null;
  end if;
  v_host := regexp_replace(regexp_replace(lower(v_parts[2]), '^www\.', ''), ':(80|443)$', '');
  v_rest := coalesce(v_parts[3], '');
  if v_host = 'github.com' then
    -- A pull request's files, checks and comments are still that pull request.
    v_gh := regexp_match(v_rest, '^/([^/?#]+)/([^/?#]+)/(pull|issues)/([0-9]+)([/?#]|$)');
    if v_gh is not null then
      return 'github.com/' || lower(v_gh[1]) || '/' || lower(v_gh[2]) || '/' || v_gh[3] || '/' || v_gh[4];
    end if;
  end if;
  -- An #anchor is a place on the page; #/ and #! are pages of their own.
  if v_rest !~ '#[/!]' then
    v_rest := regexp_replace(v_rest, '#.*$', '');
  end if;
  return v_host || regexp_replace(v_rest, '/+$', '');
end;
$$;

-- The shape of cards.links, held to by the table itself: a person may write
-- the column directly, and the app turns every url into a link.
create function public.card_links_ok(p_links jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case when jsonb_typeof(p_links) <> 'array' then false
    else jsonb_array_length(p_links) <= 50 and not exists (
      select 1 from jsonb_array_elements(p_links) l
      where jsonb_typeof(l) <> 'object'
         or l->>'key' is null
         or l->>'key' is distinct from public.card_link_key(l->>'url')
         or length(coalesce(l->>'title', '')) > 200)
  end
$$;

alter table public.cards
  add column links jsonb not null default '[]'::jsonb,
  add column claim jsonb,
  add constraint cards_links_check check (public.card_links_ok(links)),
  add constraint cards_claim_check check (claim is null or (
    jsonb_typeof(claim) = 'object' and claim ? 'key' and claim ? 'expires_at'
    and length(coalesce(claim->>'label', '')) <= 80));
create index cards_links_idx on public.cards using gin (links jsonb_path_ops);

-- What a caller passed, as cards.links stores it: repeats dropped, order kept.
create function public.card_links_from(p_links jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_out  jsonb := '[]'::jsonb;
  v_link jsonb;
  v_key  text;
begin
  if p_links is null or jsonb_typeof(p_links) = 'null' then
    return v_out;
  end if;
  if jsonb_typeof(p_links) <> 'array' then
    perform public.orb_raise('VALIDATION', 'links must be a list of { url, title? }', jsonb_build_object('entity', 'card'));
  end if;
  for v_link in select * from jsonb_array_elements(p_links) loop
    v_key := public.card_link_key(v_link->>'url');
    if v_key is null then
      perform public.orb_raise('VALIDATION', 'each link needs a url starting with http:// or https:// (max 2000 characters)', jsonb_build_object('entity', 'card'));
    end if;
    if not v_out @> jsonb_build_array(jsonb_build_object('key', v_key)) then
      v_out := v_out || jsonb_strip_nulls(jsonb_build_object(
        'url', btrim(v_link->>'url'), 'key', v_key,
        'title', nullif(left(btrim(v_link->>'title'), 200), '')));
    end if;
  end loop;
  if jsonb_array_length(v_out) > 50 then
    perform public.orb_raise('VALIDATION', 'a card holds at most 50 links', jsonb_build_object('entity', 'card'));
  end if;
  return v_out;
end;
$$;

-- Links as they are read: without the key.
create function public.card_links_out(p_links jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(jsonb_agg(l - 'key' order by n), '[]'::jsonb)
  from jsonb_array_elements(p_links) with ordinality t(l, n)
$$;

-- One open card per link and board. The lock makes the look and the write
-- that follows it one step against another caller adding the same link.
create function public.assert_links_free(p_board_id uuid, p_links jsonb, p_card_id uuid default null)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_key   text;
  v_taken record;
begin
  for v_key in select l->>'key' from jsonb_array_elements(p_links) l order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(p_board_id::text || v_key, 0));
    select c.number into v_taken
    from public.cards c
    where c.board_id = p_board_id and c.resolved_at is null and c.id is distinct from p_card_id
      and c.links @> jsonb_build_array(jsonb_build_object('key', v_key))
    order by c.number
    limit 1;
    if found then
      perform public.orb_raise('CONFLICT',
        'that link is already on open card #' || v_taken.number,
        jsonb_build_object('entity', 'card', 'field', 'links'));
    end if;
  end loop;
end;
$$;

-- ── claims ──────────────────────────────────────────────────────────────

-- The claim as others may see it; null once it has expired. The key stays
-- inside: it is the hash of the holder's token.
create function public.live_claim(p_claim jsonb)
returns jsonb
language sql
stable
set search_path = public
as $$
  select case when (p_claim->>'expires_at')::timestamptz > clock_timestamp() then p_claim - 'key' end
$$;
create function public.claim_key(p_token uuid)
returns text
language sql
immutable
set search_path = public
as $$
  select encode(sha256(convert_to(p_token::text, 'UTF8')), 'hex')
$$;

revoke all on function public.card_links_out(jsonb) from public, anon;
grant execute on function public.card_links_out(jsonb) to authenticated, service_role;

revoke all on function public.card_link_key(text) from public, anon;
grant execute on function public.card_link_key(text) to authenticated, service_role;

revoke all on function public.card_links_ok(jsonb) from public, anon;
grant execute on function public.card_links_ok(jsonb) to authenticated, service_role;

revoke all on function public.card_links_from(jsonb) from public, anon;
grant execute on function public.card_links_from(jsonb) to authenticated, service_role;

revoke all on function public.assert_links_free(uuid, jsonb, uuid) from public, anon;
grant execute on function public.assert_links_free(uuid, jsonb, uuid) to authenticated, service_role;

revoke all on function public.live_claim(jsonb) from public, anon;
grant execute on function public.live_claim(jsonb) to authenticated, service_role;

revoke all on function public.claim_key(uuid) from public, anon;
grant execute on function public.claim_key(uuid) to authenticated, service_role;

create function public.mcp_claim_card(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_id    uuid;
  v_ws    uuid;
  v_card  public.cards;
  v_ttl   int := (p_arg->>'ttl_seconds')::int;
  v_token uuid := (p_arg->>'claim_token')::uuid;
  v_renew boolean := p_arg ? 'claim_token' and p_arg->>'claim_token' is not null;
  v_label text;
  v_until timestamptz;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_id := (p_arg->>'card_id')::uuid;
  select * into v_card from public.cards c where c.id = v_id;
  if v_card.id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_card.board_id;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'update_card', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_card.board_id) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_card.board_id, 'Card'), jsonb_build_object('entity', 'card'));
  end if;
  if v_ttl is null or v_ttl not between 30 and 86400 then
    perform public.orb_raise('VALIDATION', 'ttl_seconds must be between 30 and 86400', jsonb_build_object('entity', 'card'));
  end if;
  if v_card.resolved_at is not null then
    perform public.orb_raise('PRECONDITION', 'this card is resolved — unresolve it first', jsonb_build_object('entity', 'card'));
  end if;
  v_label := coalesce(
    nullif(left(btrim(regexp_replace(p_arg->>'label', '\s+', ' ', 'g')), 80), ''),
    nullif(current_setting('orbit.connection', true), ''),
    (select t.name from public.teams t where t.id = public.person_of(v_ws, p_user_id)));
  v_token := coalesce(v_token, gen_random_uuid());
  v_until := clock_timestamp() + make_interval(secs => v_ttl);

  -- One statement decides. A caller that waited on another's row lock has
  -- the condition read again against what that one wrote.
  update public.cards c
  set claim = jsonb_build_object(
    'key', public.claim_key(v_token),
    'label', case when v_renew and not p_arg ? 'label' then c.claim->>'label' else left(v_label, 80) end,
    'connection_name', nullif(current_setting('orbit.connection', true), ''),
    'expires_at', v_until)
  where c.id = v_id and c.resolved_at is null
    and case when v_renew then c.claim->>'key' = public.claim_key(v_token)
             else public.live_claim(c.claim) is null end;
  if not found then
    select * into v_card from public.cards c where c.id = v_id;
    if v_card.resolved_at is not null then
      perform public.orb_raise('PRECONDITION', 'this card was just resolved', jsonb_build_object('entity', 'card'));
    end if;
    perform public.orb_raise('CONFLICT',
      case when v_renew then 'you no longer hold this claim: ' else '' end
      || coalesce('claimed by "' || (public.live_claim(v_card.claim)->>'label') || '" until '
                  || to_char((v_card.claim->>'expires_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                  'it was released — claim it again without claim_token'),
      jsonb_build_object('entity', 'card', 'field', 'claim'));
  end if;
  -- Keeping a claim alive is not news.
  if not v_renew then
    perform public.log_event(p_user_id, 'claimed', 'card', v_id, v_card.board_id, v_id,
                             jsonb_build_object('label', v_label, 'until', v_until));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'card_id', v_id, 'claim_token', v_token, 'renewed', v_renew, 'expires_at', v_until));
end;
$function$;
revoke all on function public.mcp_claim_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_claim_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- The highest-priority open card of a list that nobody is working on. Cards
-- another caller is claiming at this moment are passed over, not waited for.
create function public.mcp_claim_next_card(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_list  uuid := (p_arg->>'list_id')::uuid;
  v_board uuid;
  v_ws    uuid;
  v_id    uuid;
  v_claim jsonb;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select l.board_id, b.workspace_id into v_board, v_ws
  from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list;
  if v_board is null then
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'update_card', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_board) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_board, 'Card'), jsonb_build_object('entity', 'card'));
  end if;
  select c.id into v_id
  from public.cards c
  where c.list_id = v_list and c.resolved_at is null and public.live_claim(c.claim) is null
  order by array_position(array['urgent', 'high', 'medium', 'low'], c.priority) nulls last, c.position, c.id
  limit 1
  for update skip locked;
  if v_id is null then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('claimed', false));
  end if;
  v_claim := public.mcp_claim_card(p_user_id, (p_arg - 'list_id' - 'claim_token') || jsonb_build_object('card_id', v_id), p_scope, p_ws_ops);
  return jsonb_build_object('ok', true, 'data',
    (v_claim->'data') || jsonb_build_object('claimed', true, 'card', public.mcp_card_brief(v_id)));
end;
$function$;
revoke all on function public.mcp_claim_next_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_claim_next_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- An agent lets go of what it holds. A person on the web may release any.
create function public.mcp_release_card(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_id   uuid;
  v_ws   uuid;
  v_card public.cards;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_id := (p_arg->>'card_id')::uuid;
  select * into v_card from public.cards c where c.id = v_id;
  if v_card.id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_card.board_id;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'update_card', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_card.board_id) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_card.board_id, 'Card'), jsonb_build_object('entity', 'card'));
  end if;
  -- Its own statement, after the access check: a viewer must hear READ_ONLY.
  select * into v_card from public.cards c where c.id = v_id for update;
  if public.live_claim(v_card.claim) is null then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_id, 'released', false));
  end if;
  if current_setting('orbit.agent', true) = 'true'
     and v_card.claim->>'key' is distinct from public.claim_key((p_arg->>'claim_token')::uuid) then
    perform public.orb_raise('CONFLICT',
      'claimed by "' || (v_card.claim->>'label') || '": pass the claim_token that claim_card returned, or ask your human to release it on the card',
      jsonb_build_object('entity', 'card', 'field', 'claim'));
  end if;
  update public.cards set claim = null where id = v_id;
  perform public.log_event(p_user_id, 'released', 'card', v_id, v_card.board_id, v_id,
                           jsonb_build_object('label', v_card.claim->>'label'));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_id, 'released', true));
end;
$function$;
revoke all on function public.mcp_release_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_release_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

create function public.mcp_add_card_link(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_id   uuid;
  v_ws   uuid;
  v_card public.cards;
  v_new  jsonb;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_id := (p_arg->>'card_id')::uuid;
  select * into v_card from public.cards c where c.id = v_id;
  if v_card.id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_card.board_id;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'update_card', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_card.board_id) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_card.board_id, 'Card'), jsonb_build_object('entity', 'card'));
  end if;
  v_new := public.card_links_from(jsonb_build_array(jsonb_build_object('url', p_arg->>'url', 'title', p_arg->>'title')));
  perform public.assert_links_free(v_card.board_id, v_new, v_id);
  select * into v_card from public.cards c where c.id = v_id for update;
  if v_card.links @> jsonb_build_array(jsonb_build_object('key', v_new->0->>'key')) then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'card_id', v_id, 'added', false, 'links', public.card_links_out(v_card.links)));
  end if;
  if jsonb_array_length(v_card.links) >= 50 then
    perform public.orb_raise('VALIDATION', 'a card holds at most 50 links', jsonb_build_object('entity', 'card'));
  end if;
  update public.cards set links = v_card.links || v_new where id = v_id;
  perform public.log_event(p_user_id, 'link_added', 'card', v_id, v_card.board_id, v_id, (v_new->0) - 'key');
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'card_id', v_id, 'added', true, 'links', public.card_links_out(v_card.links || v_new)));
end;
$function$;
revoke all on function public.mcp_add_card_link(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_add_card_link(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

create function public.mcp_remove_card_link(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_id   uuid;
  v_ws   uuid;
  v_card public.cards;
  v_key  text := public.card_link_key(p_arg->>'url');
  v_old  jsonb;
  v_left jsonb;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_id := (p_arg->>'card_id')::uuid;
  select * into v_card from public.cards c where c.id = v_id;
  if v_card.id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_card.board_id;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'update_card', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_card.board_id) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_card.board_id, 'Card'), jsonb_build_object('entity', 'card'));
  end if;
  select * into v_card from public.cards c where c.id = v_id for update;
  select l into v_old from jsonb_array_elements(v_card.links) l where l->>'key' = v_key;
  if v_old is not null then
    select coalesce(jsonb_agg(l order by n), '[]'::jsonb) into v_left
    from jsonb_array_elements(v_card.links) with ordinality t(l, n) where l->>'key' <> v_key;
    update public.cards set links = v_left where id = v_id;
    perform public.log_event(p_user_id, 'link_removed', 'card', v_id, v_card.board_id, v_id, v_old - 'key');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'card_id', v_id, 'removed', v_old is not null, 'links', public.card_links_out(coalesce(v_left, v_card.links))));
end;
$function$;
revoke all on function public.mcp_remove_card_link(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_remove_card_link(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

create function public.mcp_find_cards_by_link(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_key    text := public.card_link_key(p_arg->>'url');
  v_status text := public.mcp_card_status(p_arg);
  v_board  uuid := nullif(p_arg->>'board_id', '')::uuid;
  v_ws     uuid;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if v_key is null then
    perform public.orb_raise('VALIDATION', 'url must start with http:// or https:// (max 2000 characters)', jsonb_build_object('entity', 'card'));
  end if;
  if v_board is not null then
    select b.workspace_id into v_ws from public.boards b where b.id = v_board;
    if v_ws is null then
      perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
    end if;
    if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'get_cards', v_ws) then
      perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
    end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', coalesce((
    select jsonb_agg(public.mcp_card_brief(p.id) || jsonb_build_object('board_id', p.board_id, 'board_name', p.board_name)
                     order by p.resolved_at is not null, p.created_at desc, p.id)
    from (
      select c.id, c.board_id, b.name as board_name, c.resolved_at, c.created_at
      from public.cards c join public.boards b on b.id = c.board_id
      where c.links @> jsonb_build_array(jsonb_build_object('key', v_key))
        and (v_board is null or c.board_id = v_board)
        and (v_status = 'all' or (c.resolved_at is null) = (v_status = 'open'))
        and public.mcp_scope_ok(p_scope, b.workspace_id)
        and public.mcp_op_ok(p_ws_ops, 'get_cards', b.workspace_id)
      order by c.resolved_at is not null, c.created_at desc, c.id
      limit 200
    ) p), '[]'::jsonb), 'next_cursor', null));
end;
$function$;
revoke all on function public.mcp_find_cards_by_link(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_find_cards_by_link(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- ── the functions that already carried a card ───────────────────────────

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
    'links', public.card_links_out(c.links),
    'claim', public.live_claim(c.claim),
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
  v_links    jsonb := public.card_links_from(p_arg->'links');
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
  if jsonb_typeof(p_arg->'tag_ids') not in ('array', 'null') then
    perform public.orb_raise('VALIDATION', 'tag_ids must be a list', jsonb_build_object('entity', 'tag'));
  end if;
  if jsonb_typeof(p_arg->'tag_ids') = 'array' then
    select coalesce(array_agg(distinct t.id), '{}') into v_tags
    from jsonb_array_elements_text(p_arg->'tag_ids') x
    join public.tags t on t.id::text = lower(x)
      and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id);
    if cardinality(v_tags) <> (select count(distinct lower(x)) from jsonb_array_elements_text(p_arg->'tag_ids') x) then
      perform public.orb_raise('VALIDATION', 'tag_ids holds a tag this workspace does not have (see list_tags)', jsonb_build_object('entity', 'tag'));
    end if;
  end if;

  perform public.assert_links_free(v_board_id, v_links);

  -- Atomic append: concurrent creators serialize on the list_seq row,
  -- so parallel calls can never land on the same position — and the
  -- allocation rides this call's transaction (a failed insert rolls
  -- the sequence back with it, no gaps).
  v_pos := public.allocate_card_position(v_list_id);
  if p_arg ? 'priority' and nullif(p_arg->>'priority', '') is not null
     and p_arg->>'priority' not in ('low', 'medium', 'high', 'urgent') then
    perform public.orb_raise('VALIDATION', 'priority must be one of low, medium, high, urgent (or empty)');
  end if;
  insert into public.cards (board_id, list_id, title, description, position, priority, links, created_by, client_op)
  values (v_board_id, v_list_id, left(coalesce(p_arg->>'title', 'Untitled'), 200),
          left(coalesce(p_arg->>'description', ''), 8000), v_pos,
          nullif(p_arg->>'priority', ''), v_links, p_user_id,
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

CREATE OR REPLACE FUNCTION public.resolve_card(p_card_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board uuid;
  v_user  uuid := auth.uid();
begin
  if p_card_id is null or v_user is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  select c.board_id into v_board
  from public.cards c
  where c.id = p_card_id and c.resolved_at is null;
  if v_board is null then
    -- #257: the capsule keeps resolved cards, so "already gone" is a
    -- state the row itself can answer for — but only for a caller who
    -- could still have resolved it. The access check is the same one
    -- resolve always ran; a stranger or a viewer keeps the identical
    -- NOT_FOUND whether the card is missing, hidden or
    -- visible-but-not-theirs, so nothing about existence leaks.
    select c.board_id into v_board
    from public.cards c
    where c.id = p_card_id and c.resolved_at is not null;
    if v_board is not null and public.user_board_access(v_board) = 'edit' then
      return jsonb_build_object('ok', true, 'data',
        jsonb_build_object('card_id', p_card_id, 'resolved', true, 'already_resolved', true));
    end if;
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if public.user_board_access(v_board) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;

  update public.cards set resolved_at = now(), resolved_by = v_user, claim = null
  where id = p_card_id;
  perform public.log_event(v_user, 'resolved', 'card', p_card_id, v_board, p_card_id, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('card_id', p_card_id, 'resolved', true));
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
