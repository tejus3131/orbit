-- 0114: offline conflicts and idempotent replay (card #257, ADR-0025,
-- amending ADR-0022 point 2).
--
-- A change queued offline never silently overrides a teammate's:
--   * move and update of a card accept an OPTIONAL p_arg key `expected`
--     — the value the user saw when they made the edit. When the row's
--     CURRENT value differs from both `expected` and the new value, the
--     teammate's change stays and the caller is refused with CONFLICT
--     and a plain human message. Without `expected` the ops are
--     byte-for-byte what they were (online edits, MCP tools).
--   * Replayed creates with the same client_op produce exactly one row
--     and return it: card comments and board chat messages join lists,
--     boards and cards (0107's pattern) — duplicate stamps are cleared
--     (keeping the earliest; no row is deleted) before each partial
--     unique index lands.
--   * Deleting a card or list that is already gone succeeds and says so
--     for the web path, WITHOUT changing authorization: someone without
--     access is refused exactly as before (the same NOT_FOUND whether
--     the row is gone or merely invisible — nothing about existence
--     leaks), and the idempotent "already gone" answer is only reached
--     through an anchor the caller is still authorized to see.
--
-- Deploy-safe while the previously deployed app runs: every function
-- keeps its signature (create or replace), `expected` is optional, and
-- the app that never sends it behaves exactly as before.

-- ── 1. one row per client_op, without deleting anything (0107/0071) ───────
-- A retried create that landed twice left two rows with one stamp. Both
-- may have been edited since, so neither is removed: the EARLIEST keeps
-- the stamp and the later ones lose only the stamp, which nothing needs
-- once a write is long durable. board_messages already did this (0071);
-- cards did this (0107). Here: card_comments, lists, boards.

update public.card_comments c
set client_op = null
where c.client_op is not null
  and exists (
    select 1
    from public.card_comments d
    where d.client_op = c.client_op
      and (d.created_at, d.id) < (c.created_at, c.id)
  );

create unique index if not exists card_comments_client_op_key
  on public.card_comments (client_op)
  where client_op is not null;

update public.lists l
set client_op = null
where l.client_op is not null
  and exists (
    select 1
    from public.lists d
    where d.client_op = l.client_op
      and (d.created_at, d.id) < (l.created_at, d.id)
  );

create unique index if not exists lists_client_op_key
  on public.lists (client_op)
  where client_op is not null;

update public.boards b
set client_op = null
where b.client_op is not null
  and exists (
    select 1
    from public.boards d
    where d.client_op = b.client_op
      and (d.created_at, d.id) < (b.created_at, b.id)
  );

create unique index if not exists boards_client_op_key
  on public.boards (client_op)
  where client_op is not null;

-- ── 2. mcp_update_card: latest definition
--    0113_notification_writes_db_functions.sql
--    + the offline `expected` guard (#257) and the row lock that makes
--      compare-and-write atomic against a teammate's concurrent edit. ───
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
  v_push     jsonb := '[]'::jsonb;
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
  -- A guarded edit locks the row first (see mcp_move_card: its own
  -- statement, so a viewer is still answered READ_ONLY).
  if p_arg ? 'expected' then
    perform 1 from public.cards c where c.id = v_card_id for update;
  end if;
  select c.board_id, c.title, coalesce(c.priority, ''), c.description
  into v_board_id, v_title, v_prio, v_desc
  from public.cards c where c.id = v_card_id;
  if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_card', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;

  -- The offline conflict guard (#257, ADR-0025 amending ADR-0022 point
  -- 2): a queued edit never silently overrides a teammate's. For each
  -- field being changed the caller may state the value they saw
  -- (`expected`); when the row's current value differs from BOTH that
  -- and the new value, the teammate's change stays and the caller is
  -- asked. Fields not being changed are never compared (different
  -- fields merge), and a caller that saw the current value — or a
  -- teammate that already wrote the new value — proceeds as before.
  -- Null and '' read alike for descriptions (the null -> '' edit IS a
  -- change for the trail, but they are visually one value to the person
  -- who queued the edit).
  if p_arg ? 'expected' then
    if p_arg ? 'title' and p_arg->'expected' ? 'title'
       and v_title is distinct from left(coalesce(p_arg->'expected'->>'title', ''), 200)
       and v_title is distinct from left(coalesce(p_arg->>'title', ''), 200) then
      perform public.orb_raise('CONFLICT',
        'Someone else renamed this card while you were offline — it kept their title',
        jsonb_build_object('entity', 'card', 'field', 'title'));
    end if;
    if p_arg ? 'description' and p_arg->'expected' ? 'description'
       and coalesce(v_desc, '') is distinct from left(coalesce(p_arg->'expected'->>'description', ''), 8000)
       and coalesce(v_desc, '') is distinct from left(coalesce(p_arg->>'description', ''), 8000) then
      perform public.orb_raise('CONFLICT',
        'Someone else changed this card''s description while you were offline — it kept their text',
        jsonb_build_object('entity', 'card', 'field', 'description'));
    end if;
    if p_arg ? 'priority' and p_arg->'expected' ? 'priority'
       and v_prio is distinct from coalesce(nullif(p_arg->'expected'->>'priority', ''), '')
       and v_prio is distinct from coalesce(nullif(p_arg->>'priority', ''), '') then
      perform public.orb_raise('CONFLICT',
        'Someone else changed this card''s priority while you were offline — it kept their choice',
        jsonb_build_object('entity', 'card', 'field', 'priority'));
    end if;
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
    -- Derived from the card row this op just wrote, by its definer
    -- writer. Best effort too.
    begin
      v_push := v_push || public.notify_card_description_mentions(v_card_id);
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
    -- wrapper's job, so the inserted rows ride the result. Derived from
    -- the card's assignee rows by their definer writer. Best effort: a
    -- notification failure never broke the app's write.
    begin
      v_push := v_push || public.notify_new_assignees(v_card_id, v_prev);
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
    -- The loud rows this op's writers just inserted (web push fan-out;
    -- the edge function only serialises "data", so agents never see
    -- this).
    'notifications', v_push);

end;
$$;

-- ── 3. mcp_move_card: latest definition 0101_card_write_path.sql ──────────
-- + the offline `expected` guard (#257) and the row lock that makes
--   compare-and-write atomic against a teammate's concurrent move.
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
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_card_id, 'list_id', (p_arg->>'list_id')::uuid, 'position', v_pos));

end;
$$;

-- ── 4. mcp_add_comment: latest definition
--    0113_notification_writes_db_functions.sql
--    + the idempotency fast path and the ON CONFLICT fallback (#257):
--      a replayed comment answers with the row that already exists —
--      no second comment, no second event, no second notification. ──
create or replace function public.mcp_add_comment(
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
  v_ws       uuid;
  v_new_id   uuid;
  v_created  timestamptz;
  v_author   text;
  v_avatar   text;
  v_push     jsonb := '[]'::jsonb;
  v_mention  jsonb;
  v_withheld jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The body contract the app's cleanText enforced: non-empty, at the
  -- column's limit (the MCP schema already caps agents at 2000).
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Comment cannot be empty', jsonb_build_object('entity', 'comment'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- The card may still be known by its provisional (temp) id — the
  -- durable row carries the same client_op. RLS gates the fallback.
  if not exists (select 1 from public.cards c where c.id = v_card_id)
     and p_arg ? 'card_client_op' then
    select c.id into v_card_id
    from public.cards c
    where c.client_op = (p_arg->>'card_client_op')::uuid
    limit 1;
  end if;
  select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'add_comment', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Idempotent create (#257): this client_op already minted a comment
  -- for this user — the create is a RETRY (offline queue replay, a
  -- lost ACK). Answer with the existing row; no second comment, no
  -- second event, no second notification. RLS scopes the read to the
  -- caller's visible comments and user_id pins it to their own.
  if p_arg ? 'client_op' and nullif(p_arg->>'client_op', '') is not null then
    select cm.id, cm.created_at into v_new_id, v_created
    from public.card_comments cm
    where cm.client_op = (p_arg->>'client_op')::uuid
      and cm.user_id = p_user_id
    limit 1;
    if v_new_id is not null then
      select coalesce(nullif(pr.display_name, ''), 'Someone'),
             coalesce(pr.avatar_url, '')
      into v_author, v_avatar
      from public.card_comments cm
      left join public.profiles pr on pr.id = cm.user_id
      where cm.id = v_new_id;
      return jsonb_build_object(
        'ok', true,
        'data', jsonb_build_object(
          'comment_id', v_new_id,
          'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                        'author_id', p_user_id, 'author_name', v_author,
                                        'avatar_url', nullif(v_avatar, '')),
          'delivered_mentions', '[]'::jsonb,
          'withheld_mentions', jsonb_build_object('users', '[]'::jsonb, 'teams', '[]'::jsonb)),
        'notifications', '[]'::jsonb);
    end if;
  end if;
  -- Server-assigned send order: parallel posters serialize on the
  -- per-card chat_seq counter, and the allocation rides this call's
  -- transaction (a failed insert rolls the sequence back with it).
  insert into public.card_comments (card_id, user_id, body, seq, client_op)
  values (v_card_id, p_user_id, left(p_arg->>'body', 4000),
          public.allocate_chat_seq('card_comment', v_card_id),
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  -- The race the fast path cannot see: two sends of the same client_op
  -- in flight at once. The partial unique index collapses them into
  -- one row; the loser reads the winner's row back out below.
  on conflict (client_op) where client_op is not null do nothing
  returning id, created_at into v_new_id, v_created;
  if v_new_id is null then
    select cm.id, cm.created_at into v_new_id, v_created
    from public.card_comments cm
    where cm.client_op = (p_arg->>'client_op')::uuid
      and cm.user_id = p_user_id
    limit 1;
    if v_new_id is null then
      perform public.orb_raise('CONFLICT', 'that client_op is already in use');
    end if;
    -- Lost the ON CONFLICT race: the row exists now — hand it back
    -- exactly like the fast path does (its event and notifications
    -- rode the winner's call).
    select coalesce(nullif(pr.display_name, ''), 'Someone'),
           coalesce(pr.avatar_url, '')
    into v_author, v_avatar
    from public.card_comments cm
    left join public.profiles pr on pr.id = cm.user_id
    where cm.id = v_new_id;
    return jsonb_build_object(
      'ok', true,
      'data', jsonb_build_object(
        'comment_id', v_new_id,
        'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                      'author_id', p_user_id, 'author_name', v_author,
                                      'avatar_url', nullif(v_avatar, '')),
        'delivered_mentions', '[]'::jsonb,
        'withheld_mentions', jsonb_build_object('users', '[]'::jsonb, 'teams', '[]'::jsonb)),
      'notifications', '[]'::jsonb);
  end if;
  -- The trail row the web writer logged (entity = the comment itself).
  perform public.log_event(p_user_id, 'comment.created', 'comment', v_new_id, v_board_id, null,
          jsonb_build_object('card_id', v_card_id));
  -- Notifications by each person's CARD level: mentions stay loud; the
  -- card's followers (creator + assignees) default to 'all' — quiet
  -- chat rows. Derived from the comment row this op just wrote, by
  -- its definer writer. Best effort: a notification failure never
  -- loses the comment (L4 rule 5).
  begin
    v_mention := public.notify_comment_mentions(v_new_id);
    v_push := v_push || coalesce(v_mention->'loud', '[]'::jsonb);
  exception when others then
    raise warning 'add_comment mention notifications failed: %', sqlerrm;
    v_mention := jsonb_build_object('loud', '[]'::jsonb,
                                    'withheld_users', '[]'::jsonb,
                                    'withheld_teams', '[]'::jsonb);
  end;
  v_withheld := jsonb_build_object(
    'users', coalesce(v_mention->'withheld_users', '[]'::jsonb),
    'teams', coalesce(v_mention->'withheld_teams', '[]'::jsonb));
  -- Mention backlinks: cards cited in the comment get a 'mentioned' row
  -- in their own trail; boards cited get a message in their own chat.
  -- Best effort in the app — failures never broke the comment.
  begin
    perform public.log_card_mentions(p_arg->>'body', 'comment', v_board_id, v_card_id, v_new_id);
    perform public.log_board_mentions(p_arg->>'body', 'comment', v_board_id, v_card_id, v_new_id);
  exception when others then
    raise warning 'add_comment backlinks failed: %', sqlerrm;
  end;
  -- The minted row (the web relay's instant add): author identity rides
  -- the result, so the wrapper stays one RPC.
  select coalesce(nullif(pr.display_name, ''), 'Someone'),
         coalesce(pr.avatar_url, '')
  into v_author, v_avatar
  from public.card_comments cm
  left join public.profiles pr on pr.id = cm.user_id
  where cm.id = v_new_id;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'comment_id', v_new_id,
      'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                    'author_id', p_user_id, 'author_name', v_author,
                                    'avatar_url', nullif(v_avatar, '')),
      'delivered_mentions', coalesce((
        select jsonb_agg(distinct t->>'user_id' order by (t->>'user_id'))
        from jsonb_array_elements(coalesce(v_mention->'loud', '[]'::jsonb)) t), '[]'::jsonb),
      'withheld_mentions', v_withheld),
    -- The loud rows the comment's writer just inserted (web push
    -- fan-out; the edge function only serialises "data", so agents
    -- never see this).
    'notifications', v_push);

end;
$$;

-- ── 5. mcp_post_board_message: latest definition
--    0113_notification_writes_db_functions.sql
--    + the idempotency fast path and the ON CONFLICT fallback (#257):
--      the partial unique index (0071) finally gets its friendly read
--      — a replayed message returns the row instead of a unique
--      violation. ──────────────────────────────────────────────────
create or replace function public.mcp_post_board_message(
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
  v_ws       uuid;
  v_new_id   uuid;
  v_created  timestamptz;
  v_author   text;
  v_avatar   text;
  v_push     jsonb := '[]'::jsonb;
  v_mention  jsonb;
  v_withheld jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Message cannot be empty', jsonb_build_object('entity', 'message'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'post_board_message', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- Board chat needs edit access (card comments are open to viewers).
  if public.user_board_access(v_board_id) = 'view' then
    perform public.orb_raise('READ_ONLY', 'Board chat: read-only — you only have VIEW access to this board. Card comments still work; posting to the board chat does not.', jsonb_build_object('entity', 'board'));
  end if;
  -- Idempotent create (#257): this client_op already minted a message
  -- for this user — the create is a RETRY. Answer with the existing
  -- row; no second message, no second event, no second notification.
  if p_arg ? 'client_op' and nullif(p_arg->>'client_op', '') is not null then
    select m.id, m.created_at into v_new_id, v_created
    from public.board_messages m
    where m.client_op = (p_arg->>'client_op')::uuid
      and m.user_id = p_user_id
    limit 1;
    if v_new_id is not null then
      select coalesce(nullif(pr.display_name, ''), 'Someone'),
             coalesce(pr.avatar_url, '')
      into v_author, v_avatar
      from public.board_messages m
      left join public.profiles pr on pr.id = m.user_id
      where m.id = v_new_id;
      return jsonb_build_object(
        'ok', true,
        'data', jsonb_build_object(
          'message_id', v_new_id,
          'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                        'author_id', p_user_id, 'author_name', v_author,
                                        'avatar_url', nullif(v_avatar, '')),
          'delivered_mentions', '[]'::jsonb,
          'withheld_mentions', jsonb_build_object('users', '[]'::jsonb, 'teams', '[]'::jsonb)),
        'notifications', '[]'::jsonb);
    end if;
  end if;
  -- Server-assigned send order, riding this call's transaction.
  insert into public.board_messages (board_id, user_id, body, seq, client_op)
  values (v_board_id, p_user_id, left(p_arg->>'body', 4000),
          public.allocate_chat_seq('board_message', v_board_id),
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  -- The partial unique index (0071) is the enforcement; this is the
  -- friendly loser's read (the index used to surface as a bare unique
  -- violation).
  on conflict (client_op) where client_op is not null do nothing
  returning id, created_at into v_new_id, v_created;
  if v_new_id is null then
    select m.id, m.created_at into v_new_id, v_created
    from public.board_messages m
    where m.client_op = (p_arg->>'client_op')::uuid
      and m.user_id = p_user_id
    limit 1;
    if v_new_id is null then
      perform public.orb_raise('CONFLICT', 'that client_op is already in use');
    end if;
    select coalesce(nullif(pr.display_name, ''), 'Someone'),
           coalesce(pr.avatar_url, '')
    into v_author, v_avatar
    from public.board_messages m
    left join public.profiles pr on pr.id = m.user_id
    where m.id = v_new_id;
    return jsonb_build_object(
      'ok', true,
      'data', jsonb_build_object(
        'message_id', v_new_id,
        'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                      'author_id', p_user_id, 'author_name', v_author,
                                      'avatar_url', nullif(v_avatar, '')),
        'delivered_mentions', '[]'::jsonb,
        'withheld_mentions', jsonb_build_object('users', '[]'::jsonb, 'teams', '[]'::jsonb)),
      'notifications', '[]'::jsonb);
  end if;
  -- The trail row the web writer logged (entity = the message itself).
  perform public.log_event(p_user_id, 'chat.message', 'message', v_new_id, v_board_id, null,
          '{}'::jsonb);
  -- Notifications by each person's board-chat level: mentions stay
  -- loud, 'all' subscribers get quiet chat rows. Derived from the
  -- message row this op just wrote, by its definer writer. Best
  -- effort.
  begin
    v_mention := public.notify_board_message_mentions(v_new_id);
    v_push := v_push || coalesce(v_mention->'loud', '[]'::jsonb);
  exception when others then
    raise warning 'post_board_message mention notifications failed: %', sqlerrm;
    v_mention := jsonb_build_object('loud', '[]'::jsonb,
                                    'withheld_users', '[]'::jsonb,
                                    'withheld_teams', '[]'::jsonb);
  end;
  v_withheld := jsonb_build_object(
    'users', coalesce(v_mention->'withheld_users', '[]'::jsonb),
    'teams', coalesce(v_mention->'withheld_teams', '[]'::jsonb));
  -- Mention backlinks: cards cited in the message get a row in their
  -- own trail; boards cited get a message in their own chat. Best
  -- effort — never blocks the message.
  begin
    perform public.log_card_mentions(p_arg->>'body', 'chat', v_board_id, null, v_new_id);
    perform public.log_board_mentions(p_arg->>'body', 'chat', v_board_id, null, v_new_id);
  exception when others then
    raise warning 'post_board_message backlinks failed: %', sqlerrm;
  end;
  -- The minted row (the web relay's instant add).
  select coalesce(nullif(pr.display_name, ''), 'Someone'),
         coalesce(pr.avatar_url, '')
  into v_author, v_avatar
  from public.board_messages m
  left join public.profiles pr on pr.id = m.user_id
  where m.id = v_new_id;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'message_id', v_new_id,
      'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                    'author_id', p_user_id, 'author_name', v_author,
                                    'avatar_url', nullif(v_avatar, '')),
      'delivered_mentions', coalesce((
        select jsonb_agg(distinct t->>'user_id' order by (t->>'user_id'))
        from jsonb_array_elements(coalesce(v_mention->'loud', '[]'::jsonb)) t), '[]'::jsonb),
      'withheld_mentions', v_withheld),
    'notifications', v_push);

end;
$$;

-- ── 6. mcp_create_list: latest definition 0103_board_write_path.sql ───────
-- + the idempotency fast path and the ON CONFLICT fallback (#257).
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
  -- ACK). Answer with the existing row, wherever it sits now; no
  -- second list, no second 'created' event.
  if p_arg ? 'client_op' and nullif(p_arg->>'client_op', '') is not null then
    select l.id into v_new_id
    from public.lists l
    where l.client_op = (p_arg->>'client_op')::uuid
      and l.board_id = v_board_id
    limit 1;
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
    select l.id into v_new_id
    from public.lists l
    where l.client_op = (p_arg->>'client_op')::uuid
      and l.board_id = v_board_id
    limit 1;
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

-- ── 7. mcp_create_board: latest definition 0103_board_write_path.sql ──────
-- + the idempotency fast path and the ON CONFLICT fallback (#257).
--   The replay returns BEFORE the default lists: the board that already
--   exists carries the three it was created with.
create or replace function public.mcp_create_board(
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
  v_name text;
  v_new_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if coalesce(nullif(p_arg->>'workspace_id', ''), '') = '' then
    select wm.workspace_id into v_ws
    from public.workspace_members wm
    where wm.user_id = p_user_id
      and public.mcp_scope_ok(p_scope, wm.workspace_id)
    order by wm.created_at
    limit 1;
  else
    v_ws := (p_arg->>'workspace_id')::uuid;
  end if;
  if v_ws is null then
    perform public.orb_raise('PRECONDITION', 'no workspace for this account', jsonb_build_object('entity', 'workspace'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'create_board', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The workspace's board-creation policy, same rule as the web UI.
  if not (
    public.user_workspace_role(v_ws) in ('owner', 'admin')
    or (select w.board_creation from public.workspaces w where w.id = v_ws) = 'everyone'
    or ((select w.board_creation from public.workspaces w where w.id = v_ws) = 'team_admins'
        and exists (
          select 1 from public.team_members tm
          join public.teams t on t.id = tm.team_id
          where t.workspace_id = v_ws
            and tm.user_id = p_user_id
            and tm.role = 'admin'))
  ) then
    perform public.orb_raise('FORBIDDEN', 'this workspace does not allow you to create boards', jsonb_build_object('entity', 'workspace'));
  end if;
  -- The web writer's cleanText contract: a present name is trimmed and
  -- must not be empty; an ABSENT name keeps the agent default.
  v_name := case when p_arg ? 'name' then left(btrim(coalesce(p_arg->>'name', '')), 80)
                 else 'Untitled' end;
  if p_arg ? 'name' and nullif(v_name, '') is null then
    perform public.orb_raise('VALIDATION', 'Board name cannot be empty');
  end if;

  -- Idempotent create (#257): this client_op already minted a board for
  -- this user — the create is a RETRY. Answer with the existing board
  -- (its default lists rode the original call); no second board, no
  -- second 'created' event.
  if p_arg ? 'client_op' and nullif(p_arg->>'client_op', '') is not null then
    select b.id into v_new_id
    from public.boards b
    where b.client_op = (p_arg->>'client_op')::uuid
      and b.owner_id = p_user_id
    limit 1;
    if v_new_id is not null then
      return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));
    end if;
  end if;

  insert into public.boards (name, workspace_id, owner_id, description, client_op)
  values (v_name, v_ws, p_user_id,
          left(coalesce(p_arg->>'description', ''), 4000),
          -- The web's provisional-create identity stamp (0012). Agents
          -- never send one (the tool schema is additionalProperties:
          -- false).
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  -- The race the fast path cannot see: two sends of the same client_op
  -- in flight at once. The partial unique index collapses them into
  -- one row; the loser reads the winner's id back out below.
  on conflict (client_op) where client_op is not null do nothing
  returning id into v_new_id;
  if v_new_id is null then
    select b.id into v_new_id
    from public.boards b
    where b.client_op = (p_arg->>'client_op')::uuid
      and b.owner_id = p_user_id
    limit 1;
    if v_new_id is null then
      perform public.orb_raise('CONFLICT', 'that client_op is already in use');
    end if;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));
  end if;
  insert into public.lists (board_id, name, position)
  values (v_new_id, 'To do', 1), (v_new_id, 'In progress', 2), (v_new_id, 'Done', 3);
  perform public.log_event(p_user_id, 'board.created', 'board', v_new_id, v_new_id, null,
                           jsonb_build_object('name', v_name));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));

end;
$$;

-- ── 8. resolve_card: latest definition 0097_error_catalogue.sql ────────────
-- + already-resolved idempotency (#257). The web app's "delete a card"
-- IS resolve (the time capsule, 0059), so a queued delete replaying
-- after a teammate already resolved the card reports success instead
-- of wedging the queue. Authorization is unchanged: the caller still
-- needs edit access, and anyone without it keeps today's exact
-- NOT_FOUND — a missing card and a hidden one read alike to them.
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

  update public.cards set resolved_at = now(), resolved_by = v_user
  where id = p_card_id;
  perform public.log_event(v_user, 'resolved', 'card', p_card_id, v_board, p_card_id, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('card_id', p_card_id, 'resolved', true));
end;
$function$
;

-- ── 8b. mcp_resolve_card: latest definition 0097_error_catalogue.sql ──────
-- + the already-resolved report (#257): resolve_card's idempotent
-- answer (already_resolved) now rides the op's data, so the web
-- replay of a queued delete can tell "just resolved" from "someone
-- beat me to it". Everything else is byte-for-byte the 0097 op.
create or replace function public.mcp_resolve_card(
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
  v_ret      jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem (the convention every op carries).
  if not exists (select 1 from public.cards c where c.id = v_card_id) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id))
       or not public.mcp_op_ok(p_ws_ops, 'resolve_card', (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_ret := public.resolve_card(v_card_id);
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('card_id', v_card_id, 'resolved', true)
    || coalesce(v_ret->'data', '{}'::jsonb));

end;
$$;

-- ── 9. mcp_delete_list: latest definition 0097_error_catalogue.sql ─────────
-- + already-gone idempotency (#257): an offline-queued delete replaying
-- after a teammate already deleted the list reports success — but only
-- through an anchor the caller is STILL authorized to see: the
-- 'list.deleted' trail row (entity_id has no FK on purpose — history
-- stays). The anchor read rides the caller's own RLS (events are
-- readable exactly where the board is), and the answer additionally
-- requires EDIT access, so a stranger or a viewer keeps today's exact
-- NOT_FOUND — the same refusal for a gone list and an invisible one,
-- and therefore no way to learn whether the row exists.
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
  -- workspace and saw the permission error instead.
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
  -- 0059: lists never take their cards with them — a list with cards
  -- (resolved or not) refuses to delete.
  if exists (select 1 from public.cards c where c.list_id = v_list_id) then
    perform public.orb_raise('PRECONDITION', 'this list still holds cards — move or resolve them first', jsonb_build_object('entity', 'list'));
  end if;
  delete from public.lists where id = v_list_id;
  if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list')); end if;
  -- entity_id has no FK on purpose: the list is gone, history stays.
  perform public.log_event(p_user_id, 'list.deleted', 'list', v_list_id, v_board_id, null,
                           '{}'::jsonb);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_list_id, 'board_id', v_board_id, 'deleted', true));

end;
$$;

-- ── grants: every redefined signature restated, so the web path's
-- legality never depends on an older migration (0103's pattern). ─────
revoke execute on function public.mcp_update_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_update_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_move_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_move_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_add_comment(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_add_comment(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_post_board_message(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_post_board_message(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_create_list(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_list(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_create_board(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_board(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_delete_list(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_delete_list(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.resolve_card(uuid) from anon;
revoke execute on function public.resolve_card(uuid) from public;
grant  execute on function public.resolve_card(uuid) to authenticated, service_role;
revoke execute on function public.mcp_resolve_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_resolve_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
