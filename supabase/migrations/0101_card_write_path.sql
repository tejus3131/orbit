-- 0101: single write path for cards & tags, part 1 (card #129, ADR-5).
--
-- The web server fns now call the same per-op functions the MCP ops run
-- (web: supabase.rpc under the caller's JWT; mcp_caller_ok pins the
-- acting user to the JWT subject). Web calls leave p_scope/p_ws_ops at
-- their defaults (unrestricted — RLS is the gate) and carry no agent
-- provenance (orbit.agent stays unset, so events/notifications read as
-- human-made). This migration closes the gaps the TS writer had that
-- the SQL ops lacked, so the cutover keeps every web behaviour:
--
--   * create_card: the client_op identity stamp (provisional creates —
--     the sync engine's echo matches the durable row by it).
--   * update_card: client_op resolution (a card opened mid-provisional
--     still carries its temp id), the description event's from/to '' —
--     the trail's diff renderer only renders string snapshots —
--     assignment notifications exclude the actor (the app never
--     notifies you for your own assign), description mentions notify
--     exactly like the app did (access-checked audience, per-person
--     card-level prefs, direct + team + @all), and backlink/notification
--     failures never break the write (L4 rule 5 — wrapped, warned).
--   * move_card: a missing target list reads as not-found (the missing-
--     entity convention), and the timeline keeps the app's noise filter
--     (same-name lists are not a move worth logging).
--   * create_tag: the result carries name + description (the web
--     composer's find-or-create returns them).
--
-- Every recreated function is rebuilt from its LATEST definition
-- (0097_error_catalogue.sql); errors go through public.orb_raise. The
-- per-op returns grow a sibling "notifications" array — the loud rows
-- the op just inserted, so the web wrapper can web-push them (MCP never
-- pushed; the edge function only serialises "data", so agents never
-- see the key).

-- ── helper: description mentions, exactly the app's fan-out ───────────────
-- Parse [x](user:uuid) / [x](team:uuid) / [All](all:everyone) chips out of
-- a card's NEW description and notify the accessible targets, respecting
-- each person's per-card chat level (default mentions_team — the same
-- default the app passes; prefs rows are other users', so under the
-- caller's RLS the read stays empty exactly as it does in the app).
-- Returns the inserted rows as jsonb descriptors (user_id, kind, card_id,
-- board_id, actor_id, body) for the web push fan-out.
create or replace function public.notify_card_description_mentions(
  p_actor_id uuid,
  p_board_id uuid,
  p_card_id uuid,
  p_body text
) returns jsonb
language plpgsql
security invoker
set search_path to public
as $$
declare
  v_all boolean := p_body ~* '\]\(all:everyone\)';
  v_targets uuid[];
  v_rows jsonb;
begin
  -- Callable through PostgREST like the ops that use it, so it pins the
  -- actor to the JWT subject the same way (ADR-5).
  if not public.mcp_caller_ok(p_actor_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;

  -- The audience (a pure read — WITH is safe on the read side).
  with
    direct as (
      select distinct (m[1])::uuid as uid
      from regexp_matches(coalesce(p_body, ''),
                          '\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
    ),
    teamies as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(p_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.team_members tm on tm.team_id = (m[1])::uuid
    ),
    audience as (
      -- The app's audience is ONLY the mention targets (an @all alone
      -- addresses nobody here) — minus the author.
      select u.uid,
             exists (select 1 from direct d where d.uid = u.uid) as is_direct,
             exists (select 1 from teamies t where t.uid = u.uid) as is_team
      from (select uid from direct union select uid from teamies) u
      where u.uid is distinct from p_actor_id
    ),
    accessible as (
      -- Mirror the app's filterInaccessible (the user_board_access
      -- rules): a mention that lands on someone who cannot see the
      -- board must not notify.
      select a.uid, a.is_direct, a.is_team,
             coalesce((select cp.level from public.chat_prefs cp
                        where cp.user_id = a.uid
                          and cp.scope_type = 'card' and cp.scope_id = p_card_id),
                      'mentions_team') as level
      from audience a
      where exists (select 1 from public.board_access ba
                     where ba.board_id = p_board_id and ba.user_id = a.uid)
         or exists (select 1 from public.boards b
                     where b.id = p_board_id and b.owner_id = a.uid)
         or exists (select 1 from public.boards b
                     join public.workspace_members wm on wm.workspace_id = b.workspace_id
                     where b.id = p_board_id and wm.user_id = a.uid
                       and wm.role in ('owner', 'admin'))
         or exists (select 1 from public.team_members tm
                     join public.board_team_access bta on bta.team_id = tm.team_id
                     where bta.board_id = p_board_id and tm.user_id = a.uid)
    )
  select coalesce(array_agg(c.uid order by c.uid), '{}'::uuid[])
  into v_targets
  from accessible c
  where c.level <> 'none'
    and (c.is_direct or v_all or (c.is_team and c.level in ('mentions_team', 'all')));

  if array_length(v_targets, 1) is null then
    return '[]'::jsonb;
  end if;

  -- The loud rows: a PLAIN insert-select over the resolved targets —
  -- never a data-modifying CTE (an INSERT inside a CTE fails the
  -- notifications RLS WITH CHECK, which reads the caller's JWT).
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select t, 'mention', p_card_id, p_board_id, p_actor_id,
         left(coalesce(p_body, ''), 200)
  from unnest(v_targets) as t;

  -- The inserted rows, as descriptors for the web push fan-out (the
  -- same set the insert just wrote).
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
           'board_id', p_board_id, 'actor_id', p_actor_id,
           'body', left(coalesce(p_body, ''), 200))
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_targets) as t;
  return v_rows;
end;
$$;

revoke execute on function public.notify_card_description_mentions(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.notify_card_description_mentions(uuid, uuid, uuid, text) to authenticated, service_role;

-- ── mcp_create_card: latest definition 0097_error_catalogue.sql ────────────
-- + the client_op identity stamp (web provisional creates).
create or replace function public.mcp_create_card(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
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
          -- sync engine's echo retires the op by it. Agents never send
          -- one (the tool schema is additionalProperties: false).
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  returning id into v_new_id;
  -- (the 'created' card event right below IS the log row — activity's duplicate is gone)
  perform public.log_event(p_user_id, 'created', 'card', v_new_id, v_board_id, v_new_id,
          jsonb_build_object('title', left(coalesce(p_arg->>'title', 'Untitled'), 200),
                             'list', (select l.name from public.lists l where l.id = v_list_id)));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_new_id));

end;
$$;

-- ── mcp_update_card: latest definition 0097_error_catalogue.sql ────────────
create or replace function public.mcp_update_card(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_card_id  uuid;
  v_board_id uuid;
  v_title    text;
  v_prio     text;
  v_desc     text;
  v_prev     uuid[];
  v_added    uuid[];
  v_push     jsonb := '[]'::jsonb;
  v_rows     jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- The web's provisional echo (0012): a card opened mid-provisional can
  -- still carry its temp id — the durable row (same client_op) is
  -- already in the database. RLS gates the fallback to visible cards.
  if not exists (select 1 from public.cards c where c.id = v_card_id)
     and p_arg ? 'client_op' then
    select c.id into v_card_id
    from public.cards c
    where c.client_op = (p_arg->>'client_op')::uuid
    limit 1;
  end if;
  -- Capture the BEFORE state: timeline diffs read "from -> to"
  -- (same events the web app logged).
  select c.board_id, c.title, coalesce(c.priority, ''), c.description
  into v_board_id, v_title, v_prio, v_desc
  from public.cards c where c.id = v_card_id;
  if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_card', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;

  if p_arg ? 'title' then
    update public.cards set title = left(p_arg->>'title', 200) where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    if left(p_arg->>'title', 200) is distinct from v_title then
      perform public.log_event(p_user_id, 'renamed', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', v_title, 'to', left(p_arg->>'title', 200)));
    end if;
  end if;
  if p_arg ? 'description' then
    update public.cards set description = left(coalesce(p_arg->>'description', ''), 8000) where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    -- The trail renders the diff only for string snapshots (0063), and a
    -- null -> '' edit IS a change (the app compared against null too).
    if v_desc is distinct from left(coalesce(p_arg->>'description', ''), 8000) then
      perform public.log_event(p_user_id, 'description', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', coalesce(v_desc, ''), 'to', left(coalesce(p_arg->>'description', ''), 8000)));
      -- Mention backlinks: cards cited in the new description get a
      -- 'mentioned' row in their own trail (the host card is the
      -- dedupe anchor). Best effort in the app — failures never broke
      -- the write, so they must not here either (L4 rule 5).
      begin
        perform public.log_card_mentions(left(coalesce(p_arg->>'description', ''), 8000), 'description', v_board_id, v_card_id, v_card_id);
        perform public.log_board_mentions(left(coalesce(p_arg->>'description', ''), 8000), 'description', v_board_id, v_card_id, v_card_id);
      exception when others then
        raise warning 'update_card description backlinks failed: %', sqlerrm;
      end;
    end if;
    -- Description mentions: everyone @referenced in the description.
    -- The app notified on EVERY description-carrying update — changed
    -- or not (the drawer re-saves the field) — so the guard matches.
    -- Best effort too.
    begin
      v_push := v_push || public.notify_card_description_mentions(
        p_user_id, v_board_id, v_card_id, left(coalesce(p_arg->>'description', ''), 8000));
    exception when others then
      raise warning 'update_card mention notifications failed: %', sqlerrm;
    end;
  end if;
  if p_arg ? 'priority' then
    if nullif(p_arg->>'priority', '') is not null
       and p_arg->>'priority' not in ('low', 'medium', 'high', 'urgent') then
      perform public.orb_raise('VALIDATION', 'priority must be one of low, medium, high, urgent (or empty)');
    end if;
    update public.cards set priority = nullif(p_arg->>'priority', '') where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    if coalesce(p_arg->>'priority', '') is distinct from v_prio then
      perform public.log_event(p_user_id, 'priority', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', nullif(v_prio, ''), 'to', nullif(p_arg->>'priority', '')));
    end if;
  end if;
  -- Tags: replace the linked set (the tags themselves are shared rows).
  -- One transaction: a failure anywhere rolls the delete back, so the
  -- card never loses the tags it had (the bug this card fixes).
  if p_arg ? 'tag_ids' then
    select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
    if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
    select coalesce(array_agg(ct.tag_id order by ct.tag_id), '{}'::uuid[]) into v_prev
    from public.card_tags ct where ct.card_id = v_card_id;
    delete from public.card_tags where card_id = v_card_id;
    insert into public.card_tags (card_id, tag_id)
    select distinct v_card_id, x::uuid
    from jsonb_array_elements_text(p_arg->'tag_ids') as x
    where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      -- Tags are workspace vocabulary: only this card's workspace's
      -- tags may be attached (round-3: cross-workspace injection).
      and exists (
        select 1 from public.tags t
        where t.id = x::uuid
          and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id)
      );
    -- Timeline: tags added / removed — ids + name snapshots. This
    -- event was missing from MCP entirely (0058); the web app logs
    -- the same shape.
    if exists (
         select 1 from public.card_tags ct
         where ct.card_id = v_card_id and not (ct.tag_id = any (v_prev))
       )
       or exists (
         select 1
         from unnest(v_prev) as x
         where not exists (
           select 1 from public.card_tags ct
           where ct.card_id = v_card_id and ct.tag_id = x
         )
       ) then
      perform public.log_event(p_user_id, 'tags', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
        'added', coalesce((
          select jsonb_agg(jsonb_build_object('id', ct.tag_id, 'name', t.name) order by ct.tag_id)
          from public.card_tags ct
          join public.tags t on t.id = ct.tag_id
          where ct.card_id = v_card_id and not (ct.tag_id = any (v_prev))
        ), '[]'::jsonb),
        'removed', coalesce((
          select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.id)
          from public.tags t
          where t.id = any (v_prev)
            and not exists (
              select 1 from public.card_tags ct
              where ct.card_id = v_card_id and ct.tag_id = t.id
            )
        ), '[]'::jsonb)
      ));
    end if;
  end if;
  -- Assignees: replace-set semantics, exactly like the app's updateCard.
  if p_arg ? 'assignees' then
    select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
    if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
    -- Remember who is assigned now, so only NEWLY added people notify.
    select coalesce(array_agg(a.user_id order by a.user_id), '{}'::uuid[]) into v_prev
    from public.card_assignees a where a.card_id = v_card_id;
    delete from public.card_assignees where card_id = v_card_id;
    insert into public.card_assignees (card_id, user_id)
    select distinct v_card_id, x::uuid
    from jsonb_array_elements_text(p_arg->'assignees') as x
    where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    -- The app notifies people newly assigned (never the actor
    -- themselves) and web-pushes each row; the push fan-out is the web
    -- wrapper's job, so the inserted rows ride the result. Best effort:
    -- a notification failure never broke the app's write.
    begin
      -- Who is newly assigned (never the actor) — resolved first so
      -- the insert can stay a PLAIN insert-select (an INSERT inside a
      -- data-modifying CTE fails the notifications RLS WITH CHECK,
      -- which reads the caller's JWT).
      select coalesce(array_agg(a.user_id order by a.user_id), '{}'::uuid[]) into v_added
      from public.card_assignees a
      where a.card_id = v_card_id
        and not (a.user_id = any (v_prev))
        and a.user_id is distinct from p_user_id;
      if array_length(v_added, 1) > 0 then
        insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
        select t, 'assignment', v_card_id, v_board_id, p_user_id, null
        from unnest(v_added) as t;
        -- The inserted rows, as descriptors for the web push fan-out.
        select coalesce(jsonb_agg(jsonb_build_object(
                 'user_id', t, 'kind', 'assignment', 'card_id', v_card_id,
                 'board_id', v_board_id, 'actor_id', p_user_id, 'body', null)
               order by t), '[]'::jsonb)
        into v_rows
        from unnest(v_added) as t;
        v_push := v_push || v_rows;
      end if;
    exception when others then
      raise warning 'update_card assignment notifications failed: %', sqlerrm;
    end;
    -- Timeline: who got assigned / unassigned — ids + name snapshots
    -- (0058: chips resolve the CURRENT name by id; the snapshot is
    -- the fallback when the person is gone — the app's own fallback
    -- chain: display name, email local part, 'someone'). Only logged
    -- when the replace actually changed the set (same noise filter as
    -- the web writer).
    if exists (
         select 1 from public.card_assignees a
         where a.card_id = v_card_id and not (a.user_id = any (v_prev))
       )
       or exists (
         select 1
         from unnest(v_prev) as x
         where not exists (
           select 1 from public.card_assignees a
           where a.card_id = v_card_id and a.user_id = x
         )
       ) then
      perform public.log_event(p_user_id, 'assignees', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
        'added', coalesce((
          select jsonb_agg(jsonb_build_object('id', a.user_id, 'name', coalesce(pr.display_name, split_part(pr.email, '@', 1), 'someone')) order by a.user_id)
          from public.card_assignees a
          left join public.profiles pr on pr.id = a.user_id
          where a.card_id = v_card_id and not (a.user_id = any (v_prev))
        ), '[]'::jsonb),
        'removed', coalesce((
          select jsonb_agg(jsonb_build_object('id', pr.id, 'name', coalesce(pr.display_name, split_part(pr.email, '@', 1), 'someone')) order by pr.id)
          from public.profiles pr
          where pr.id = any (v_prev)
            and not exists (
              select 1 from public.card_assignees a
              where a.card_id = v_card_id and a.user_id = pr.id
            )
        ), '[]'::jsonb)
      ));
    end if;
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('card_id', v_card_id) || coalesce((select jsonb_build_object('title', c.title, 'priority', c.priority, 'description', c.description) from public.cards c where c.id = v_card_id), '{}'::jsonb),
    -- The loud rows this op just inserted (web push fan-out; the edge
    -- function only serialises "data", so agents never see this).
    'notifications', v_push);

end;
$$;

-- ── mcp_move_card: latest definition 0097_error_catalogue.sql ──────────────
create or replace function public.mcp_move_card(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_card_id  uuid;
  v_board_id uuid;
  v_list_id  uuid;
  v_from_name text;
  v_resolved timestamptz;
  v_pos      double precision;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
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
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_card_id, 'list_id', (p_arg->>'list_id')::uuid, 'position', v_pos));

end;
$$;

-- ── mcp_create_tag: latest definition 0097_error_catalogue.sql ─────────────
-- + name/description in the result (the web composer's find-or-create
-- returns them).
create or replace function public.mcp_create_tag(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_ws uuid;
  v_new_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Find-or-create, like the app's composer: lowercased, <= 24 chars.
  -- The name is REQUIRED (the app's cleanText refuses empty names) —
  -- agents now get the same contract, instead of a silently created
  -- ''-named tag.
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'create_tag', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if nullif(btrim(coalesce(p_arg->>'name', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Tag name cannot be empty');
  end if;
  insert into public.tags (workspace_id, name, description)
  values (v_ws, lower(left(btrim(p_arg->>'name'), 24)), left(coalesce(p_arg->>'description', ''), 500))
  on conflict (workspace_id, name) do nothing
  returning id into v_new_id;
  if v_new_id is null then
    select t.id into v_new_id from public.tags t
    where t.workspace_id = v_ws and t.name = lower(left(btrim(p_arg->>'name'), 24));
  end if;
  if v_new_id is null then
    perform public.orb_raise('FORBIDDEN', 'no access to create tags in this workspace', jsonb_build_object('entity', 'workspace'));
  end if;
  return jsonb_build_object('ok', true, 'data',
    coalesce((select jsonb_build_object('tag_id', t.id, 'name', t.name, 'description', t.description)
              from public.tags t where t.id = v_new_id), '{}'::jsonb));

end;
$$;

-- Grants: the signatures are unchanged (0084 set these), restated so the
-- web path's legality never depends on an old migration's loop.
revoke execute on function public.mcp_create_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_update_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_update_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_move_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_move_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_create_tag(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_tag(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
