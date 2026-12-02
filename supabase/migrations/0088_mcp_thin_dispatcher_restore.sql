-- 0088: restore the thin mcp_exec dispatcher (card #106 prerequisite).
--
-- 0083 reduced mcp_exec to ADR-5's thin dispatcher: session setup, then one
-- dispatch line per op to public.mcp_<op>(p_user_id, p_arg, v_scope,
-- p_ws_ops). 0085 (the rebrand) then redefined mcp_exec from an older,
-- pre-0080 copy: 54 inline branches, so the live MCP path has ignored the
-- per-op functions ever since. The scope and access fixes that live in the
-- per-op functions never reached MCP.
--
-- Op-by-op diff, for the record: 0085's inline body is byte-identical to
-- 0076's mcp_exec once 'flowdeck' is read as 'orbit'. It carries no
-- behaviour newer than the per-op functions; the only intentional 0085
-- change inside it is the provenance GUC (flowdeck.agent -> orbit.agent).
-- Both bodies handle the same 54 ops. This migration is therefore 0083's
-- dispatcher with the orbit.agent GUC, the same signature, and the
-- service_role-only grant (mcp_exec trusts p_user_id).
--
-- 0085 also missed one per-op function: mcp_merge_tags (0081) still
-- stood the tag guard down with flowdeck.purge, while 0085's
-- guard_tag_delete reads orbit.purge, so merge_tags through the per-op
-- function would have been refused by the capsule guard. It is
-- redefined below with orbit.purge; the body is otherwise unchanged.
--
-- No table or row changes: function bodies and grants only.

CREATE OR REPLACE FUNCTION public.mcp_merge_tags(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT '{}'::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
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
  if not exists (select 1 from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid)
     or not exists (select 1 from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid) then
    raise exception 'tag not found or no access';
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid))
     or not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'merge_tags', (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid))
     or not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid)) then
    raise exception 'this connection does not have that permission in this workspace';
  end if;
  if (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid)
     is distinct from
     (select t.workspace_id from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid) then
    raise exception 'cannot merge tags from different workspaces';
  end if;
  -- Owners/admins: links move to the target (duplicates skipped),
  -- the source tag disappears.
  if (p_arg->>'source_tag_id')::uuid = (p_arg->>'target_tag_id')::uuid then
    raise exception 'source and target are the same tag';
  end if;
  -- v_count = cards that actually moved (row count of the insert).
  insert into public.card_tags (card_id, tag_id)
  select ct.card_id, (p_arg->>'target_tag_id')::uuid
  from public.card_tags ct
  where ct.tag_id = (p_arg->>'source_tag_id')::uuid
    and not exists (
      select 1 from public.card_tags t2
      where t2.card_id = ct.card_id and t2.tag_id = (p_arg->>'target_tag_id')::uuid
    );
  get diagnostics v_count = row_count;
  -- The merge's source-tag removal is the one deliberate deletion:
  -- the capsule's guard stands down for it (owners/admins-gated op,
  -- the same standing-down the sanctioned purge uses). NOTE: text
  -- chips citing the source tag still dangle — rewriting message
  -- bodies is a separate piece of work.
  perform set_config('orbit.purge', 'on', true);
  delete from public.tags where id = (p_arg->>'source_tag_id')::uuid;
  perform set_config('orbit.purge', '', true);
  if not found then raise exception 'tag not found or no access'; end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('target_tag_id', (p_arg->>'target_tag_id')::uuid, 'merged_tag_id', (p_arg->>'source_tag_id')::uuid, 'cards_moved', v_count));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_exec(p_user_id uuid, p_op text, p_arg jsonb DEFAULT '{}'::jsonb, p_workspace_ids uuid[] DEFAULT '{}'::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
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

  -- The connection's workspace boundary: empty array = unrestricted.
  v_scope := coalesce(p_workspace_ids, '{}'::uuid[]);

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
