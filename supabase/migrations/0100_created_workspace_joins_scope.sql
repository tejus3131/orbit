-- 0100: a workspace created through a scoped MCP connection joins that
-- connection's scope (card #112, ADR-21).
--
-- create_workspace succeeded but left the new workspace unusable on the
-- creating connection: the consent-time workspace_ops never grows, so
-- list_workspaces hid the workspace and every follow-up op failed with
-- ORB_OUT_OF_SCOPE. The maintainer's decision (ADR-21): the new
-- workspace joins the creating connection's scope with ALL workspace
-- permissions — the user is its owner, so the grant is exactly what
-- they could grant themselves on the connection page — and the result
-- says so, with the link to the connection page where they can narrow
-- it.
--
-- Security shape (each pinned in 14_created_workspace_scope.test.sql):
--   * only the connection whose token id the caller carries gains the
--     bucket — mcp_exec threads p_token_id from the edge function, and
--     the update is additionally pinned to the PAT's own user (RLS
--     aside, the WHERE says it);
--   * only the workspace THIS call just created (v_new_id from the
--     INSERT) — no argument can name an existing workspace;
--   * only per-workspace tokens (workspace_ops not null) grow. Legacy
--     tokens keep their own rules: unrestricted ones already see the
--     workspace (no change, nothing to record), scoped ones are still
--     refused outright;
--   * connections without the account 'create_workspace' grant are
--     still refused (mcp_op_ok, unchanged) — read-only and
--     account-restricted connections gain nothing;
--   * no other scope widens: existing buckets are merged, not replaced.
--
-- Auditable: the scope change is recorded in api_token_events (one
-- append-only row per grown token, owner-readable only).
--
-- Function rebuilds follow the card rule: both recreated functions are
-- their LATEST definitions (mcp_exec and mcp_create_workspace from
-- 0097) with only this card's changes, raising through
-- public.orb_raise. Adding a parameter changes each signature, so the
-- old-signature function is dropped first and its grants are restated.

-- ── the audit log for connection scope changes ──────────────────────────
-- Append-only: rows are inserted when a token's scope changes outside
-- the user's own edits, never updated. The snapshot fields ride in
-- `detail` (the 0058 lesson — history renders even when the entity is
-- gone).
create table public.api_token_events (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references public.api_tokens (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  -- Nulled, not cascaded: the row outlives the workspace, and `detail`
  -- keeps its id and name.
  workspace_id uuid references public.workspaces (id) on delete set null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index api_token_events_token_idx on public.api_token_events (token_id, created_at);

alter table public.api_token_events enable row level security;

-- Strictly the owner's — a token's scope history is the user's own
-- security record. The MCP path writes under the PAT user's RLS context
-- (mcp_exec becomes them), so the insert policy is the same owner rule.
create policy api_token_events_select_own on public.api_token_events
  for select using (user_id = auth.uid());
create policy api_token_events_insert_own on public.api_token_events
  for insert with check (user_id = auth.uid());

revoke insert, update, delete on public.api_token_events from anon;

-- ── the full workspace grant, as one SQL list ───────────────────────────
-- Every workspace-level op the taxonomy can grant plus the baseline
-- pair (src/lib/mcp-permissions.ts: WORKSPACE_ENTITIES + BASELINE_OPS)
-- — exactly the bucket the consent page stores for an owner with
-- everything ticked. The parity test in src/lib/mcp-permissions.test.ts
-- pins this list to the taxonomy, so a new op fails CI here until the
-- grant follows it.
create or replace function public.orb_workspace_ops_all() returns text[]
language sql immutable
set search_path = public
as $$
  select array[
    'add_comment', 'add_team_member', 'check_mention_access', 'create_board', 'create_card',
    'create_list', 'create_tag', 'create_team', 'delete_board',
    'delete_board_message', 'delete_comment', 'delete_list',
    'edit_board_message', 'edit_comment', 'get_board', 'get_board_full',
    'get_card_events', 'get_cards', 'get_me', 'get_user',
    'grant_board_access', 'invite_member', 'list_board_messages',
    'list_boards', 'list_comments', 'list_pending_invites', 'list_tags',
    'list_teams', 'list_workspace_members', 'list_workspaces',
    'merge_tags', 'move_card', 'post_board_message',
    'remove_team_member', 'rename_board', 'rename_list', 'rename_tag',
    'request_board_access', 'resolve_access_request', 'resolve_card',
    'search', 'unresolve_card', 'update_board', 'update_card',
    'update_list', 'update_team'
  ]::text[]
$$;

revoke execute on function public.orb_workspace_ops_all() from public, anon;
grant execute on function public.orb_workspace_ops_all() to authenticated, service_role;

-- ── mcp_create_workspace: the latest definition (0097) + the join ────────
drop function if exists public.mcp_create_workspace(uuid, jsonb, uuid[], jsonb);

create or replace function public.mcp_create_workspace(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null,
  p_token_id uuid default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_new_id uuid;
  v_token_has_ops boolean;
  v_token_scope uuid[];
  v_full boolean := false;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'create_workspace', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  -- The scope compartmentalization only vetoes LEGACY tokens — for
  -- them, scope is the only grant boundary. A per-workspace token
  -- that carries the account 'create workspaces' grant creates
  -- regardless of which workspaces it is scoped to: the account
  -- bucket is the user's explicit, separate choice.
  if p_ws_ops is null and cardinality(p_scope) > 0 then
    perform public.orb_raise('OUT_OF_SCOPE', 'a workspace-scoped connection cannot create workspaces', jsonb_build_object('entity', 'workspace'));
  end if;
  insert into public.workspaces (name, slug, owner_id)
  values (left(coalesce(p_arg->>'name', 'Untitled'), 80),
          -- Random suffix: two workspaces in the same second by the
          -- same user no longer collide on the slug.
          'ws-' || left(p_user_id::text, 8) || '-' || floor(extract(epoch from now()))::int::text
            || '-' || substr(md5(random()::text), 1, 4),
          p_user_id)
  returning id into v_new_id;
  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_new_id, p_user_id, 'owner');

  -- ── ADR-21: the new workspace joins the creating connection ─────────
  -- Only when the caller speaks for a connection (p_token_id). The
  -- token row — not the passed arguments — decides the shape, so a
  -- crafted call cannot convert a legacy token or claim a grant that
  -- did not land. The update runs under the PAT user's RLS context
  -- and is doubly pinned: own token only, per-workspace shape only.
  if p_token_id is not null then
    select t.workspace_ops is not null, t.workspace_scope
      into v_token_has_ops, v_token_scope
      from public.api_tokens t
      where t.id = p_token_id and t.user_id = p_user_id;
    if v_token_has_ops then
      -- ALL workspace permissions (the user is the owner — the grant
      -- is exactly what they could grant themselves). Existing
      -- buckets merge, never replace: || keeps every other scope
      -- byte-for-byte.
      update public.api_tokens
        set workspace_ops = workspace_ops
             || jsonb_build_object(v_new_id::text, to_jsonb(public.orb_workspace_ops_all()))
        where id = p_token_id and user_id = p_user_id and workspace_ops is not null;
      v_full := found;
      if v_full then
        insert into public.api_token_events (token_id, user_id, kind, workspace_id, detail)
        values (p_token_id, p_user_id, 'workspace_scope_added', v_new_id,
                jsonb_build_object('workspace_id', v_new_id,
                                   'workspace_name', left(coalesce(p_arg->>'name', 'Untitled'), 80),
                                   'grant', 'all workspace ops'));
      end if;
    else
      -- Legacy token: its scope never grows here. Unrestricted ones
      -- (no workspace_scope) already see every workspace they create.
      v_full := v_token_scope is null;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('workspace_id', v_new_id)
    || case when p_token_id is not null then jsonb_build_object(
         'connection_id', p_token_id,
         'connection_path', '/connection/' || p_token_id::text,
         'scope_note', case when v_full
           then 'this connection now has full access to the new workspace — the user can restrict it on the connection page'
           else 'this connection gained no additional access to the new workspace'
         end)
       else '{}'::jsonb end);

end;
$$;

revoke execute on function public.mcp_create_workspace(uuid, jsonb, uuid[], jsonb, uuid) from public, anon;
grant execute on function public.mcp_create_workspace(uuid, jsonb, uuid[], jsonb, uuid) to authenticated, service_role;

-- ── mcp_exec: the latest definition (0097) + p_token_id ──────────────────
-- The thin dispatcher stays thin: it only carries the calling
-- connection's id through to create_workspace (the one op that needs
-- it). Every other dispatch line is byte-identical to 0097.
drop function if exists public.mcp_exec(uuid, text, jsonb, uuid[], jsonb);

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
  if p_user_id is null or not exists (select 1 from public.profiles where id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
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

    else
      perform public.orb_raise('VALIDATION', 'unknown op', jsonb_build_object('op', p_op));
  end case;
end;
$function$;

revoke execute on function public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid) from public, anon, authenticated;
grant execute on function public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid) to service_role;
