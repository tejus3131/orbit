-- 0179: agents add, read and remove files (ADR-0053). They act as their person:
-- the same functions, limits and rights as in 0178. The MCP server adds the
-- addresses, which only the storage API can sign.

/* May this connection add or remove files here? Putting one on a card is
   editing it; one for a message is part of posting. */
create function public.mcp_may_file(p_channel public.channels, p_on_card boolean, p_scope uuid[], p_ws_ops jsonb)
returns boolean
language sql
stable
set search_path = public
as $$
  select public.mcp_scope_ok(p_scope, p_channel.workspace_id)
     and public.mcp_op_ok(p_ws_ops,
           case when p_on_card then 'update_card'
                when p_channel.kind = 'board' then 'post_board_message'
                else 'add_comment' end, p_channel.workspace_id)
$$;

create function public.mcp_add_file(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_channel public.channels;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if (p_arg->>'card_id' is null) = (p_arg->>'board_id' is null) then
    perform public.orb_raise('VALIDATION', 'give card_id or board_id, not both', jsonb_build_object('entity', 'file'));
  end if;
  select * into v_channel from public.channels c
   where (c.kind = 'card' and c.card_id = (p_arg->>'card_id')::uuid)
      or (c.kind = 'board' and c.board_id = (p_arg->>'board_id')::uuid);
  if v_channel.id is null then
    perform public.orb_raise('NOT_FOUND', 'card or board not found, or no access', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_may_file(v_channel, coalesce((p_arg->>'on_card')::boolean, false), p_scope, p_ws_ops) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('file_id', public.start_file(p_arg)));
end;
$$;

create function public.mcp_finish_file(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_done jsonb;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Only its own person can finish it, and starting it was checked.
  v_done := public.finish_file((p_arg->>'file_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'file_id', v_done->'id', 'name', v_done->'name', 'reference', v_done->'reference'));
end;
$$;

create function public.mcp_get_files(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if (p_arg->>'card_id' is null) = (p_arg->'file_ids' is null) then
    perform public.orb_raise('VALIDATION', 'give card_id or file_ids, not both', jsonb_build_object('entity', 'file'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object(
             'file_id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'card_id', c.card_id,
             'message_id', f.message_id, 'on_card', f.on_card, 'created_at', f.created_at) order by f.created_at, f.id)
      from public.files f join public.channels c on c.id = f.channel_id
     where f.ready
       and case when p_arg->'file_ids' is null then c.card_id = (p_arg->>'card_id')::uuid
                else f.id in (select e::uuid from jsonb_array_elements_text(p_arg->'file_ids') e) end
       and public.mcp_scope_ok(p_scope, c.workspace_id)
       and public.mcp_op_ok(p_ws_ops, 'get_cards', c.workspace_id)), '[]'::jsonb)));
end;
$$;

create function public.mcp_remove_file(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_id      uuid := (p_arg->>'file_id')::uuid;
  v_file    public.files;
  v_channel public.channels;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select * into v_file from public.files where id = v_id;
  select * into v_channel from public.channels where id = v_file.channel_id;
  if v_channel.id is null then
    perform public.orb_raise('NOT_FOUND', 'file not found or no access', jsonb_build_object('entity', 'file'));
  end if;
  if not public.mcp_may_file(v_channel, v_file.on_card, p_scope, p_ws_ops) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  perform public.remove_file(v_id);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('file_id', v_id, 'removed', true));
end;
$$;

revoke all on function public.mcp_add_file(uuid, jsonb, uuid[], jsonb), public.mcp_finish_file(uuid, jsonb, uuid[], jsonb), public.mcp_get_files(uuid, jsonb, uuid[], jsonb), public.mcp_remove_file(uuid, jsonb, uuid[], jsonb),
  public.mcp_may_file(public.channels, boolean, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_add_file(uuid, jsonb, uuid[], jsonb), public.mcp_finish_file(uuid, jsonb, uuid[], jsonb), public.mcp_get_files(uuid, jsonb, uuid[], jsonb), public.mcp_remove_file(uuid, jsonb, uuid[], jsonb),
  public.mcp_may_file(public.channels, boolean, uuid[], jsonb) to authenticated, service_role;

-- 0177's dispatcher, plus the four.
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
  -- Except a click in a panel (0164): that is the person, and only
  -- panel_click_exec says so.
  perform set_config('orbit.agent',
    case when current_setting('orbit.panel', true) = 'true' then '' else 'true' end, true);
  -- And which connection made them, read here: past the role switch below the
  -- tokens are out of reach.
  perform set_config('orbit.connection',
    coalesce((select t.name from public.api_tokens t where t.id = p_token_id), ''), true);
  perform set_config('orbit.connection_id', coalesce(p_token_id::text, ''), true);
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

  -- A change to a card someone else is working on stops here (0166).
  perform public.assert_claim_held(p_op, p_arg, v_scope, p_ws_ops);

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

    when 'list_waiting_cards' then
      return public.mcp_list_waiting_cards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'ask_on_card' then
      return public.mcp_ask_on_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'finish_card' then
      return public.mcp_finish_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_updates' then
      return public.mcp_get_updates(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'answer_card_question' then
      return public.mcp_answer_card_question(p_user_id, p_arg, v_scope, p_ws_ops);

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

    when 'add_file' then
      return public.mcp_add_file(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'finish_file' then
      return public.mcp_finish_file(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_files' then
      return public.mcp_get_files(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_file' then
      return public.mcp_remove_file(p_user_id, p_arg, v_scope, p_ws_ops);

    else
      perform public.orb_raise('VALIDATION', 'unknown op', jsonb_build_object('op', p_op));
  end case;
end;
$function$;
