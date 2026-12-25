-- A card made in one go, and cards coloured by priority.
--
-- 1. create_card takes assignees, in the same transaction, so nobody sees a
--    card appear without the people it is for. An unknown one refuses the
--    call, like an unknown tag.
-- 2. A description given at creation now tells the people it mentions and
--    leaves backlinks, as writing it on the card afterwards always did.
-- 3. accounts.priority_colors: a personal choice, off until turned on. On the
--    account, like the theme, so it follows the person to every device.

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
  v_people   text[];
  v_push     jsonb := '[]'::jsonb;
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

  if jsonb_typeof(p_arg->'assignees') not in ('array', 'null') then
    perform public.orb_raise('VALIDATION', 'assignees must be a list', jsonb_build_object('entity', 'team'));
  end if;
  if jsonb_typeof(p_arg->'assignees') = 'array' then
    select coalesce(array_agg(distinct lower(x)), '{}') into v_people
    from jsonb_array_elements_text(p_arg->'assignees') x;
    if cardinality(v_people) <> (
      select count(*) from public.teams t
      where t.id::text = any (v_people) and t.kind <> 'everyone'
        and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id)) then
      perform public.orb_raise('VALIDATION', 'assignees holds someone this workspace does not have (see list_workspace_members and list_teams)', jsonb_build_object('entity', 'team'));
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
    if cardinality(v_people) > 0 then
      -- The one place that assigns, logs and notifies. No scope passed: this
      -- connection may create here, and whom the card is for is part of that.
      v_push := coalesce(public.mcp_update_card(p_user_id, jsonb_build_object(
        'card_id', v_new_id, 'assignees', to_jsonb(v_people)))->'notifications', '[]'::jsonb);
    end if;
    if coalesce(p_arg->>'description', '') <> '' then
      -- Best effort, as in update_card: neither may cost the card.
      begin
        perform public.log_card_mentions(left(p_arg->>'description', 8000), 'description', v_board_id, v_new_id, v_new_id);
        perform public.log_board_mentions(left(p_arg->>'description', 8000), 'description', v_board_id, v_new_id, v_new_id);
      exception when others then
        raise warning 'create_card description backlinks failed: %', sqlerrm;
      end;
      begin
        v_push := v_push || public.notify_card_description_mentions(v_new_id);
      exception when others then
        raise warning 'create_card mention notifications failed: %', sqlerrm;
      end;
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
    'card_id', v_new_id, 'number', (select c.number from public.cards c where c.id = v_new_id)),
    'notifications', v_push);

end;
$function$;

alter table public.accounts add column priority_colors boolean not null default false;

-- 0145, plus the new column: a change on one device reaches the others.
CREATE OR REPLACE FUNCTION public.rt_user_broadcast_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.theme is not distinct from old.theme
     and new.priority_colors is not distinct from old.priority_colors
     and new.display_name is not distinct from old.display_name
     and new.avatar_url is not distinct from old.avatar_url then
    return null;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'user_profile', 'id', new.id, 'op', 'update'),
      'update', 'user:' || new.id, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$function$;

drop trigger rt_user_broadcast_profile on public.accounts;
create trigger rt_user_broadcast_profile
  after update of theme, priority_colors, display_name, avatar_url
  on public.accounts
  for each row
  execute function public.rt_user_broadcast_profile();
