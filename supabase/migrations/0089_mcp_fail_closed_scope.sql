-- 0089: fail-closed MCP workspace scope (card #106, review finding A-26).
--
-- mcp_scope_ok (0051) read an EMPTY scope as "unrestricted", and the edge
-- function's scopeOf() returned [] for a per-workspace token that has
-- only the account ("*") bucket. So an account-only connection's
-- list_notifications / mark_all_notifications_read reached notifications
-- from every workspace: the '*' grant passed mcp_op_ok, and the empty
-- scope passed mcp_scope_ok.
--
-- The scope now has three states, decided by the caller:
--   NULL      unrestricted (legacy tokens without workspace_scope; any
--             direct per-op call that omits p_scope, e.g. the web path,
--             where RLS is the only gate);
--   {a, ...}  only those workspaces;
--   {}        no workspace at all.
-- mcp_exec derives NULL vs {} from the token shape (p_ws_ops null =
-- legacy) and the edge function now sends null vs [] deliberately.
--
-- Changes:
--   1. mcp_scope_ok: NULL = every workspace; an empty array matches none.
--   2. Every mcp_<op>'s p_scope default becomes NULL (was '{}'), so a
--      call that omits the scope keeps meaning "unrestricted" under the
--      new rule. Bodies are untouched: the loop re-creates each function
--      from its own current definition with only the default rewritten;
--      CREATE OR REPLACE keeps owner and grants.
--   3. list_notifications / mark_all_notifications_read: the
--      `cardinality(p_scope) = 0 or ...` short-circuit becomes
--      `p_scope is null or ...`.
--   4. list_workspaces keeps listing the user's workspaces for an
--      account-only connection: that IS the account-level grant ("List
--      workspaces: see your workspaces" on the consent page). A connection
--      with workspace buckets still sees only those.
--   5. mcp_exec: p_workspace_ids defaults to NULL and is normalized as
--      above.
--
-- No table or row changes: function bodies, defaults and grants only.

-- 1.
create or replace function public.mcp_scope_ok(p_scope uuid[], p_ws uuid)
returns boolean
language sql
immutable
as $$ select p_scope is null or coalesce(p_ws = any (p_scope), false) $$;

-- 2.
do $$
declare
  r record;
begin
  for r in
    select p.oid
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname like 'mcp\_%'
      and pg_get_function_arguments(p.oid) like '%p_scope uuid[] DEFAULT ''{}''::uuid[]%'
  loop
    execute replace(pg_get_functiondef(r.oid),
                    'p_scope uuid[] DEFAULT ''{}''::uuid[]',
                    'p_scope uuid[] DEFAULT NULL::uuid[]');
  end loop;
end $$;

-- 3.
CREATE OR REPLACE FUNCTION public.mcp_list_notifications(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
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
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'list_notifications', null) then
    raise exception 'this connection does not have that permission';
  end if;

  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    raise exception 'malformed cursor';
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    raise exception 'malformed cursor';
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'body', p.body, 'board_id', p.board_id,
        'card_id', p.card_id, 'actor_id', p.actor_id, 'subject_id', p.subject_id,
        'actor_name', p.actor_name, 'subject_name', p.subject_name,
        'subject_team_id', p.subject_team_id, 'subject_team_name', p.subject_team_name,
        'card_number', p.card_number, 'card_title', p.card_title, 'board_name', p.board_name,
        'href', p.href,
        'seen', p.seen_at is not null, 'created_at', p.created_at
      ) order by p.created_at desc, p.id desc)
      from (
        select n.id, n.kind, n.body, n.board_id, n.card_id, n.actor_id, n.subject_id,
               n.subject_team_id, n.href, n.seen_at, n.created_at,
               (select pr.display_name from public.profiles pr where pr.id = n.actor_id) as actor_name,
               (select pr.display_name from public.profiles pr where pr.id = n.subject_id) as subject_name,
               (select t.name from public.teams t where t.id = n.subject_team_id) as subject_team_name,
               (select c.number from public.cards c where c.id = n.card_id) as card_number,
               (select c.title from public.cards c where c.id = n.card_id) as card_title,
               (select b.name from public.boards b where b.id = n.board_id) as board_name
        from public.notifications n
        where n.user_id = p_user_id
          and (p_scope is null or exists (
            select 1 from public.boards b
            where b.id = n.board_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'list_notifications', b.workspace_id)))
          and (coalesce(p_arg->>'filter', 'all') <> 'unread' or n.seen_at is null)
          and (coalesce(p_arg->>'filter', 'all') <> 'read' or n.seen_at is not null)
          and (v_cur_key is null or (n.created_at, n.id) <= (v_cur_key::timestamptz, v_cur_id))
        order by n.created_at desc, n.id desc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select n.created_at::text || '|' || n.id::text
      from public.notifications n
      where n.user_id = p_user_id
        and (p_scope is null or exists (
          select 1 from public.boards b
          where b.id = n.board_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'list_notifications', b.workspace_id)))
        and (coalesce(p_arg->>'filter', 'all') <> 'unread' or n.seen_at is null)
        and (coalesce(p_arg->>'filter', 'all') <> 'read' or n.seen_at is not null)
        and (v_cur_key is null or (n.created_at, n.id) <= (v_cur_key::timestamptz, v_cur_id))
      order by n.created_at desc, n.id desc
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_mark_all_notifications_read(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_count int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    raise exception 'unknown user';
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'mark_all_notifications_read', null) then
    raise exception 'this connection does not have that permission';
  end if;

  update public.notifications n set seen_at = now()
  where n.user_id = p_user_id and n.seen_at is null
    and (p_scope is null or exists (
          select 1 from public.boards b
          where b.id = n.board_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'mark_all_notifications_read', b.workspace_id)));
  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('marked', v_count));

end;
$function$;

-- 4.
CREATE OR REPLACE FUNCTION public.mcp_list_workspaces(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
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
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    raise exception 'malformed cursor';
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    raise exception 'malformed cursor';
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', p.id, 'name', p.name, 'role', p.role, 'board_creation', p.board_creation)
        order by p.created_at, p.id
      )
      from (
        select w.id, w.name, wm.role, w.board_creation, wm.created_at
        from public.workspace_members wm
        join public.workspaces w on w.id = wm.workspace_id
        where wm.user_id = p_user_id
          and (public.mcp_scope_ok(p_scope, w.id)
               or (cardinality(p_scope) = 0 and public.mcp_op_ok(p_ws_ops, 'list_workspaces', null)))
          and (v_cur_key is null or (wm.created_at, w.id) >= (v_cur_key::timestamptz, v_cur_id))
        order by wm.created_at asc, w.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select wm.created_at::text || '|' || w.id::text
      from public.workspace_members wm
      join public.workspaces w on w.id = wm.workspace_id
      where wm.user_id = p_user_id
        and (public.mcp_scope_ok(p_scope, w.id)
               or (cardinality(p_scope) = 0 and public.mcp_op_ok(p_ws_ops, 'list_workspaces', null)))
        and (v_cur_key is null or (wm.created_at, w.id) >= (v_cur_key::timestamptz, v_cur_id))
      order by wm.created_at asc, w.id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

-- 5.
CREATE OR REPLACE FUNCTION public.mcp_exec(p_user_id uuid, p_op text, p_arg jsonb DEFAULT '{}'::jsonb, p_workspace_ids uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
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
  if p_user_id is null or not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'unknown user';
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
      return public.mcp_create_workspace(p_user_id, p_arg, v_scope, p_ws_ops);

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
      raise exception 'unknown op: %', p_op;
  end case;
end;
$function$;

revoke execute on function public.mcp_exec(uuid, text, jsonb, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.mcp_exec(uuid, text, jsonb, uuid[], jsonb) to service_role;
