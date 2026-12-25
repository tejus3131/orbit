-- An agent asks, a person answers with one click.
--
-- cards.questions holds what agents asked on a card, oldest first. On the card
-- row, like links: a question reaches the open board, its live updates and
-- the offline copy with nothing new to load. The answer is a comment written
-- by the person, so whoever reads the discussion sees who said what.

create function public.card_questions_ok(p jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case when jsonb_typeof(p) <> 'array' then false
    else jsonb_array_length(p) <= 20 and not exists (
      select 1 from jsonb_array_elements(p) q
      where jsonb_typeof(q) <> 'object' or q->>'id' is null
         or jsonb_typeof(q->'question') is distinct from 'string' or length(q->>'question') > 500
         or jsonb_typeof(q->'choices') is distinct from 'array'
         or length((q->'choices')::text) > 2000
         or length(coalesce(q->>'answer', '')) > 2000)
  end
$$;
revoke all on function public.card_questions_ok(jsonb) from public, anon;
grant execute on function public.card_questions_ok(jsonb) to authenticated, service_role;

alter table public.cards
  add column questions jsonb not null default '[]'::jsonb,
  add constraint cards_questions_check check (public.card_questions_ok(questions));

create function public.mcp_ask_on_card(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_id        uuid := (p_arg->>'card_id')::uuid;
  v_ws        uuid;
  v_card      public.cards;
  v_question  text := btrim(regexp_replace(coalesce(p_arg->>'question', ''), '\s+', ' ', 'g'));
  v_recommend text := btrim(regexp_replace(p_arg->>'recommended', '\s+', ' ', 'g'));
  v_choices   jsonb;
  v_same      jsonb;
  v_new       jsonb;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select * into v_card from public.cards c where c.id = v_id;
  if v_card.id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_card.board_id;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'add_comment', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_card.board_id) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_card.board_id, 'Card'), jsonb_build_object('entity', 'card'));
  end if;
  if v_question = '' or length(v_question) > 500 then
    perform public.orb_raise('VALIDATION', 'question must be 1 to 500 characters', jsonb_build_object('entity', 'card'));
  end if;
  if jsonb_typeof(p_arg->'choices') is distinct from 'array' then
    perform public.orb_raise('VALIDATION', 'choices must be a list of 2 to 4 short texts', jsonb_build_object('entity', 'card'));
  end if;
  select jsonb_agg(btrim(regexp_replace(c, '\s+', ' ', 'g')) order by n) into v_choices
  from jsonb_array_elements_text(p_arg->'choices') with ordinality t(c, n);
  if coalesce(jsonb_array_length(v_choices), 0) not between 2 and 4
     or exists (select 1 from jsonb_array_elements_text(v_choices) c where c = '' or length(c) > 100)
     or (select count(distinct c) from jsonb_array_elements_text(v_choices) c) < jsonb_array_length(v_choices) then
    perform public.orb_raise('VALIDATION', 'choices must be 2 to 4 different texts of at most 100 characters', jsonb_build_object('entity', 'card'));
  end if;
  if v_recommend is null or not v_choices ? v_recommend then
    perform public.orb_raise('VALIDATION', 'recommended must be one of the choices, word for word', jsonb_build_object('entity', 'card'));
  end if;

  select * into v_card from public.cards c where c.id = v_id for update;
  if v_card.resolved_at is not null then
    perform public.orb_raise('PRECONDITION', 'this card is resolved — unresolve it first', jsonb_build_object('entity', 'card'));
  end if;
  -- The same question still open is a repeat of the call, not a second one.
  select q into v_same from jsonb_array_elements(v_card.questions) q
  where q->>'question' = v_question and q->'choices' = v_choices and not q ? 'answer' limit 1;
  if v_same is not null then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'card_id', v_id, 'question_id', v_same->>'id', 'asked', false));
  end if;
  if (select count(*) from jsonb_array_elements(v_card.questions) q where not q ? 'answer') >= 5 then
    perform public.orb_raise('PRECONDITION', 'this card already has 5 open questions: wait for an answer first', jsonb_build_object('entity', 'card'));
  end if;
  v_new := jsonb_strip_nulls(jsonb_build_object(
    'id', gen_random_uuid(), 'question', v_question, 'choices', v_choices, 'recommended', v_recommend,
    'asked_at', clock_timestamp(), 'connection_name', nullif(current_setting('orbit.connection', true), '')));
  -- The latest 10 answers stay; every answer is a comment as well.
  update public.cards c
  set needs_you = true,
      questions = (
        select jsonb_agg(k.q order by k.n)
        from (select t.q, t.n, row_number() over (partition by t.q ? 'answer' order by t.n desc) as back
              from jsonb_array_elements(v_card.questions || jsonb_build_array(v_new)) with ordinality t(q, n)) k
        where not k.q ? 'answer' or k.back <= 10)
  where c.id = v_id;
  perform public.log_event(p_user_id, 'asked', 'card', v_id, v_card.board_id, v_id, jsonb_build_object('question', v_question));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'card_id', v_id, 'question_id', v_new->>'id', 'asked', true));
end;
$function$;
revoke all on function public.mcp_ask_on_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_ask_on_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- The person's answer: one of the choices, or their own words. For the web app
-- only. It is no tool, so an agent cannot answer in its human's name.
create function public.answer_card_question(p_card_id uuid, p_question_id uuid, p_answer text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_card   public.cards;
  v_q      jsonb;
  v_n      int;
  v_answer text := btrim(coalesce(p_answer, ''));
  v_sent   jsonb;
begin
  if auth.uid() is null or coalesce(current_setting('orbit.agent', true), '') = 'true' then
    perform public.orb_raise('FORBIDDEN', 'only a person can answer', jsonb_build_object('entity', 'card'));
  end if;
  select * into v_card from public.cards c where c.id = p_card_id;
  if v_card.id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if public.user_board_access(v_card.board_id) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_card.board_id, 'Card'), jsonb_build_object('entity', 'card'));
  end if;
  if v_answer = '' or length(v_answer) > 2000 then
    perform public.orb_raise('VALIDATION', 'an answer is 1 to 2000 characters', jsonb_build_object('entity', 'card'));
  end if;
  select * into v_card from public.cards c where c.id = p_card_id for update;
  select t.q, t.n - 1 into v_q, v_n
  from jsonb_array_elements(v_card.questions) with ordinality t(q, n) where t.q->>'id' = p_question_id::text;
  if v_q is null then
    perform public.orb_raise('NOT_FOUND', 'question not found', jsonb_build_object('entity', 'card'));
  end if;
  if v_q ? 'answer' then
    perform public.orb_raise('CONFLICT', 'this question was already answered: "' || left(v_q->>'answer', 100) || '"',
                             jsonb_build_object('entity', 'card', 'field', 'questions'));
  end if;
  -- The question and its choices are the agent's words: quoted in a person's
  -- comment they must not become that person's mentions.
  v_sent := public.post_message(
    (select ch.id from public.channels ch where ch.card_id = p_card_id and ch.kind = 'card'),
    '> ' || replace(v_q->>'question', '](', '] (') || E'\n\n'
      || case when v_q->'choices' ? v_answer then replace(v_answer, '](', '] (') else v_answer end);
  update public.cards c
  set questions = jsonb_set(c.questions, array[v_n::text], v_q || jsonb_build_object(
        'answer', v_answer, 'answered_at', clock_timestamp(), 'comment_id', v_sent->>'id',
        'answered_by', public.person_of((select b.workspace_id from public.boards b where b.id = v_card.board_id), auth.uid()))),
      -- Another question may still wait.
      needs_you = exists (select 1 from jsonb_array_elements(c.questions) q
                          where not q ? 'answer' and q->>'id' <> p_question_id::text)
  where c.id = p_card_id;
  return jsonb_build_object('ok', true,
    'data', jsonb_build_object('comment_id', v_sent->>'id'),
    'notifications', v_sent->'notifications');
end;
$$;
revoke all on function public.answer_card_question(uuid, uuid, text) from public, anon;
grant execute on function public.answer_card_question(uuid, uuid, text) to authenticated, service_role;

-- ── the reads, live updates and the dispatcher ──────────────────────────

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
    'status_line', nullif(c.status_line, ''),
    'needs_you', case when c.needs_you then true end,
    'open_questions', nullif((select count(*) from jsonb_array_elements(c.questions) q where not q ? 'answer'), 0),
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
    -- An answer says who gave it; its own words are in the comment too.
    'questions', nullif((
      select jsonb_agg((q - 'answered_by') || jsonb_strip_nulls(jsonb_build_object(
               'question_id', q->>'id',
               'answered_by_name', (select t.name from public.teams t where t.id = (q->>'answered_by')::uuid))) - 'id'
             order by n)
      from jsonb_array_elements(v_card.questions) with ordinality t(q, n)), '[]'::jsonb),
    -- Read them with get_notes; none means there are none.
    'notes_version', (select n.version from public.agent_notes n where n.subject_id = v_card.id),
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

    when 'set_card_status' then
      return public.mcp_set_card_status(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'ask_on_card' then
      return public.mcp_ask_on_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_notes' then
      return public.mcp_get_notes(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_notes' then
      return public.mcp_set_notes(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'append_note' then
      return public.mcp_append_note(p_user_id, p_arg, v_scope, p_ws_ops);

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
          'status_line', new.status_line,
          'needs_you',   new.needs_you,
          'questions',   new.questions,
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
            'status_line', c.status_line,
            'needs_you',   c.needs_you,
            'questions',   c.questions,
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
