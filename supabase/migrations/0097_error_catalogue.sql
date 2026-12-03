-- 0097: the error catalogue, end to end (card #120). Errors stop being
-- free-text strings: every per-op function now raises with errcode P0001,
-- message 'ORB_<CODE>' (the stable machine handle) and DETAIL = json
-- {"code","message","entity"?} — the old free-text message lives on inside
-- the detail, so logs and agents lose nothing.
--
-- Fixed code set (docs/standards/errors.md):
--   NOT_FOUND    the addressed row does not exist for this caller
--   FORBIDDEN    your role cannot do this (caller guard, owner/admin gates)
--   OUT_OF_SCOPE outside this connection's scope (MCP token boundary)
--   READ_ONLY    you only have VIEW access to the board
--   CONFLICT     the change collides with existing state
--   VALIDATION   the request itself is malformed
--   RATE_LIMITED too many requests (raised by the MCP edge function)
--   PRECONDITION a state the caller must change first (e.g. a list that
--                still holds cards)
-- OUT_OF_SCOPE and FORBIDDEN stay distinct: the first is the connection's
-- boundary (ask the user to widen the connection), the second is the
-- user's role (no connection can ever do it).
--
-- GUARD NOTE (why this migration is safe): function bodies and helpers
-- only — no table, policy, trigger or grant-semantics change. Every
-- redefined function is its LATEST definition with ONLY the raise sites
-- rewritten; the generator emitted an old→new diff of exactly those
-- lines (see the PR description). CREATE OR REPLACE keeps signatures,
-- so EXECUTE grants carry over unchanged; search_path and SECURITY
-- DEFINER settings are restated verbatim in each body. No permission
-- predicate changed: RLS stays the only security gate (the messages
-- were never gates — 0053 note 3).
--
-- One default is restated, not copied from the source file: the
-- functions whose latest file text is 0080-0083/0088 say
-- `p_scope uuid[] default '{}'::uuid[]`, but 0089's fail-closed
-- rewrite (card #106) re-created every mcp_% function from its live
-- definition with that default changed to NULL — the file text was
-- never updated. The latest definition IS the post-0089 state, so this
-- migration writes `default null::uuid[]` for them: a call that omits
-- p_scope (the web path — RLS is the only gate there) keeps meaning
-- "unrestricted", while '{}' keeps meaning "no workspace" (0089's rule).
--
-- Two new helpers:
--   orb_raise(code, message, detail?)  — the one raise site every op uses
--   mcp_write_code(board)             — READ_ONLY when the caller only has
--                                        VIEW access, NOT_FOUND otherwise
--                                        (the code twin of mcp_write_error,
--                                        same predicate, same source)

create or replace function public.orb_raise(
  p_code text,
  p_message text,
  p_detail jsonb default null
) returns void
language plpgsql
set search_path = public
as $$
declare
  v_detail jsonb := jsonb_build_object('code', p_code, 'message', p_message)
                || coalesce(p_detail, '{}'::jsonb);
begin
  -- The catalogue contract (card #120): message 'ORB_<CODE>' is the stable
  -- machine handle; the human text travels in the DETAIL json so logs and
  -- the MCP tool result keep the specifics.
  raise exception 'ORB_%', p_code
    using errcode = 'P0001',
          detail = v_detail::text;
end;
$$;

revoke execute on function public.orb_raise(text, text, jsonb) from public, anon;
grant execute on function public.orb_raise(text, text, jsonb) to authenticated, service_role;

-- The code twin of mcp_write_error (0053): same predicate, same source —
-- user_board_access() under the caller's own auth.uid(), never a trusted
-- argument. SECURITY: message/code shape only; RLS stays the gate.
create or replace function public.mcp_write_code(p_board uuid) returns text
language sql
stable
set search_path = public
as $$
  select case when public.user_board_access(p_board) = 'view'
              then 'READ_ONLY' else 'NOT_FOUND' end
$$;

revoke execute on function public.mcp_write_code(uuid) from public, anon;
grant execute on function public.mcp_write_code(uuid) to authenticated, service_role;

-- mcp_add_comment: latest definition 0080_mcp_card_comment_chat_ops.sql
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
  v_new_id   uuid;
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
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.cards c where c.id = v_card_id) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id))
       or not public.mcp_op_ok(p_ws_ops, 'add_comment', (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  insert into public.card_comments (card_id, user_id, body, seq)
  values (v_card_id, p_user_id, left(p_arg->>'body', 2000),
          public.allocate_chat_seq('card_comment', v_card_id))
  returning id into v_new_id;
  -- Mention delivery: parse user:/team: links and notify everyone
  -- who can see the board (same filter as the app's notify path).
  select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select distinct on (x) x::uuid, 'mention', v_card_id, v_board_id, p_user_id,
         left(p_arg->>'body', 200)
  from regexp_matches(p_arg->>'body', '\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m,
       unnest(array[m[1]]) as x
  where x::uuid is distinct from p_user_id
    and (
      exists (select 1 from public.board_access ba
              where ba.board_id = v_board_id and ba.user_id = x::uuid)
      or exists (select 1 from public.boards b
                 join public.workspace_members wm on wm.workspace_id = b.workspace_id
                 where b.id = v_board_id and wm.user_id = x::uuid
                   and (wm.role in ('owner','admin') or b.owner_id = x::uuid))
      or exists (select 1 from public.team_members tm
                 join public.board_team_access bta on bta.team_id = tm.team_id
                 where bta.board_id = v_board_id and tm.user_id = x::uuid)
    );
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select distinct tm.user_id, 'mention', v_card_id, v_board_id, p_user_id,
         left(p_arg->>'body', 200)
  from regexp_matches(p_arg->>'body', '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  join public.team_members tm on tm.team_id = m[1]::uuid
  where tm.user_id is distinct from p_user_id
    and (
      exists (select 1 from public.board_access ba
              where ba.board_id = v_board_id and ba.user_id = tm.user_id)
      or exists (select 1 from public.boards b
                 join public.workspace_members wm on wm.workspace_id = b.workspace_id
                 where b.id = v_board_id and wm.user_id = tm.user_id
                   and (wm.role in ('owner','admin') or b.owner_id = tm.user_id))
      or exists (select 1 from public.team_members tm2
                 join public.board_team_access bta on bta.team_id = tm2.team_id
                 where bta.board_id = v_board_id and tm2.user_id = tm.user_id)
    );
  -- Mention backlinks: every card the comment cites gets a row in
  -- its own trail ("mentioned this in a comment on #Card").
  perform public.log_card_mentions(p_arg->>'body', 'comment', v_board_id, v_card_id, v_new_id);
  -- Board backlinks: boards cited in the comment get a message in
  -- their own chat.
  perform public.log_board_mentions(p_arg->>'body', 'comment', v_board_id, v_card_id, v_new_id);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('comment_id', v_new_id));

end;
$$;

-- mcp_add_team_member: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_add_team_member(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = (p_arg->>'team_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'add_team_member', (select t.workspace_id from public.teams t where t.id = (p_arg->>'team_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  insert into public.team_members (team_id, user_id, role)
  values ((p_arg->>'team_id')::uuid, (p_arg->>'user_id')::uuid,
          case when p_arg->>'role' = 'admin' then 'admin' else 'member' end)
  on conflict (team_id, user_id) do update set role = excluded.role;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('team_id', (p_arg->>'team_id')::uuid, 'user_id', (p_arg->>'user_id')::uuid, 'role', case when p_arg->>'role' = 'admin' then 'admin' else 'member' end));

end;
$$;

-- mcp_check_mention_access: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_check_mention_access(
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
       or not public.mcp_op_ok(p_ws_ops, 'check_mention_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'blocked_users', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', x::uuid,
        'name', (select pr.display_name from public.profiles pr where pr.id = x::uuid)
      ) order by x)
      from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
      where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and not exists (select 1 from public.board_access ba
                        where ba.board_id = v_board_id and ba.user_id = x::uuid)
        and (select b.owner_id from public.boards b where b.id = v_board_id) is distinct from x::uuid
        and not exists (
          select 1 from public.workspace_members wm
          join public.boards b on b.id = v_board_id and b.workspace_id = wm.workspace_id
          where wm.user_id = x::uuid and wm.role in ('owner', 'admin'))
        and not exists (
          select 1 from public.team_members tm
          join public.board_team_access bta on bta.team_id = tm.team_id
          where bta.board_id = v_board_id and tm.user_id = x::uuid)
    ), '[]'::jsonb),
    'blocked_teams', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team_id', x::uuid,
        'name', (select t.name from public.teams t where t.id = x::uuid)
      ) order by x)
      from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
      where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and exists (select 1 from public.teams t where t.id = x::uuid and t.deactivated_at is null)
        and not exists (select 1 from public.board_team_access bta
                        where bta.board_id = v_board_id and bta.team_id = x::uuid)
    ), '[]'::jsonb),
    'can_grant',
      public.user_is_workspace_admin_of_board(v_board_id)
      or coalesce((select b.access_delegation from public.boards b where b.id = v_board_id), false),
    'can_request', true
  ));

end;
$$;

-- mcp_create_board: latest definition 0081_mcp_board_list_tag_ops.sql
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

  insert into public.boards (name, workspace_id, owner_id)
  values (left(coalesce(p_arg->>'name', 'Untitled'), 80), v_ws, p_user_id)
  returning id into v_new_id;
  insert into public.lists (board_id, name, position)
  values (v_new_id, 'To do', 1), (v_new_id, 'In progress', 2), (v_new_id, 'Done', 3);
  perform public.log_event(p_user_id, 'board.created', 'board', v_new_id, v_new_id, null,
                           jsonb_build_object('name', p_arg->>'name'));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));

end;
$$;

-- mcp_create_card: latest definition 0080_mcp_card_comment_chat_ops.sql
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
  -- so parallel calls can never land on the same position.
  v_pos := public.allocate_card_position(v_list_id);
  if p_arg ? 'priority' and nullif(p_arg->>'priority', '') is not null
     and p_arg->>'priority' not in ('low', 'medium', 'high', 'urgent') then
    perform public.orb_raise('VALIDATION', 'priority must be one of low, medium, high, urgent (or empty)');
  end if;
  insert into public.cards (board_id, list_id, title, description, position, priority, created_by)
  values (v_board_id, v_list_id, left(coalesce(p_arg->>'title', 'Untitled'), 200),
          left(coalesce(p_arg->>'description', ''), 8000), v_pos,
          nullif(p_arg->>'priority', ''), p_user_id)
  returning id into v_new_id;
  -- (the 'created' card event right below IS the log row — activity's duplicate is gone)
  perform public.log_event(p_user_id, 'created', 'card', v_new_id, v_board_id, v_new_id,
          jsonb_build_object('title', left(coalesce(p_arg->>'title', 'Untitled'), 200),
                             'list', (select l.name from public.lists l where l.id = v_list_id)));      return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_new_id));

end;
$$;

-- mcp_create_list: latest definition 0081_mcp_board_list_tag_ops.sql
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
  -- Atomic append: same guarantee as cards, per board.
  v_pos := public.allocate_list_position(v_board_id);
  insert into public.lists (board_id, name, position)
  values (v_board_id, left(coalesce(p_arg->>'name', 'New list'), 80), v_pos)
  returning id into v_new_id;
  perform public.log_event(p_user_id, 'list.created', 'list', v_new_id, v_board_id, null,
                           jsonb_build_object('name', p_arg->>'name'));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_new_id));

end;
$$;

-- mcp_create_tag: latest definition 0081_mcp_board_list_tag_ops.sql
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
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'create_tag', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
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
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('tag_id', v_new_id));

end;
$$;

-- mcp_create_team: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_create_team(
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
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'create_team', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_workspace_role(v_ws) not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'workspace owners/admins only', jsonb_build_object('entity', 'workspace'));
  end if;
  insert into public.teams (workspace_id, name, description)
  values (v_ws, left(coalesce(p_arg->>'name', 'New team'), 60),
          coalesce(p_arg->>'description', ''))
  returning id into v_new_id;
  -- The app's rule: workspace owners manage every team through their
  -- workspace powers and are NOT members by default; anyone else
  -- founds the team as its admin.
  if not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws and wm.user_id = p_user_id and wm.role = 'owner'
  ) then
    insert into public.team_members (team_id, user_id, role)
    values (v_new_id, p_user_id, 'admin');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('team_id', v_new_id));

end;
$$;

-- mcp_create_workspace: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_create_workspace(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_new_id uuid;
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
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('workspace_id', v_new_id));

end;
$$;

-- mcp_delete_board: latest definition 0081_mcp_board_list_tag_ops.sql
create or replace function public.mcp_delete_board(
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
       or not public.mcp_op_ok(p_ws_ops, 'delete_board', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- 0059/0061: a board refuses to delete while it holds cards —
  -- unless force is set, the deliberate end-of-life path (purge_board
  -- is the single sanctioned deletion; see the migration note).
  if exists (select 1 from public.cards c where c.board_id = v_board_id) then
    if p_arg->>'force' is distinct from 'true' then
      perform public.orb_raise('PRECONDITION', 'this board still holds cards — delete it with force: true to remove them permanently (a deliberate purge, fully destructive)', jsonb_build_object('entity', 'board'));
    end if;
    return public.purge_board(v_board_id);
  end if;
  delete from public.boards where id = v_board_id;
  if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Board'), jsonb_build_object('entity', 'board')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_board_id, 'deleted', true));

end;
$$;

-- mcp_delete_board_message: latest definition 0080_mcp_card_comment_chat_ops.sql
create or replace function public.mcp_delete_board_message(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Soft delete: the row stays for history, every read hides it.
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.board_messages m where m.id = (p_arg->>'message_id')::uuid and m.deleted_at is null) then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.board_messages m join public.boards b on b.id = m.board_id where m.id = (p_arg->>'message_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'delete_board_message', (select b.workspace_id from public.board_messages m join public.boards b on b.id = m.board_id where m.id = (p_arg->>'message_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Role-scoped soft delete (author / owner / admin / team admin) —
  -- the same RPC the web app calls; stamps the tombstone trail.
  perform public.delete_board_message((p_arg->>'message_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('message_id', (p_arg->>'message_id')::uuid, 'deleted', true));

-- ── workspaces + invites ────────────────────────────────────────────
end;
$$;

-- mcp_delete_card: latest definition 0080_mcp_card_comment_chat_ops.sql
create or replace function public.mcp_delete_card(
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
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.cards c where c.id = v_card_id) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id))
       or not public.mcp_op_ok(p_ws_ops, 'delete_card', (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- 0059: the time capsule — a card can never be deleted, only
  -- hidden. Agents clean up with resolve_card.
  perform public.orb_raise('PRECONDITION', 'cards cannot be deleted — resolve them instead (resolve_card)', jsonb_build_object('entity', 'card'));

end;
$$;

-- mcp_delete_comment: latest definition 0080_mcp_card_comment_chat_ops.sql
create or replace function public.mcp_delete_comment(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.card_comments cm where cm.id = (p_arg->>'comment_id')::uuid and cm.deleted_at is null) then
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.card_comments cm join public.cards c on c.id = cm.card_id join public.boards b on b.id = c.board_id where cm.id = (p_arg->>'comment_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'delete_comment', (select b.workspace_id from public.card_comments cm join public.cards c on c.id = cm.card_id join public.boards b on b.id = c.board_id where cm.id = (p_arg->>'comment_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Role-scoped soft delete (author / owner / admin / team admin) —
  -- the same RPC the web app calls; stamps the tombstone trail.
  perform public.delete_comment((p_arg->>'comment_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('comment_id', (p_arg->>'comment_id')::uuid, 'deleted', true));

end;
$$;

-- mcp_delete_list: latest definition 0081_mcp_board_list_tag_ops.sql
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
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.lists l where l.id = v_list_id) then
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

-- mcp_edit_board_message: latest definition 0080_mcp_card_comment_chat_ops.sql
create or replace function public.mcp_edit_board_message(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Editing is the author's alone (RLS, 0057); deletes are the
  -- role-scoped path, not edits.
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.board_messages m where m.id = (p_arg->>'message_id')::uuid and m.deleted_at is null) then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.board_messages m join public.boards b on b.id = m.board_id where m.id = (p_arg->>'message_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'edit_board_message', (select b.workspace_id from public.board_messages m join public.boards b on b.id = m.board_id where m.id = (p_arg->>'message_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  update public.board_messages
  set body = left(p_arg->>'body', 4000), edited_at = now()
  where id = (p_arg->>'message_id')::uuid and deleted_at is null;
  if not found then perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message')); end if;
  -- The EDIT writes backlinks too (idempotent on the source anchor).
  perform public.log_card_mentions(left(p_arg->>'body', 4000), 'chat',
          (select m.board_id from public.board_messages m where m.id = (p_arg->>'message_id')::uuid),
          null,
          (p_arg->>'message_id')::uuid);
  perform public.log_board_mentions(left(p_arg->>'body', 4000), 'chat',
          (select m.board_id from public.board_messages m where m.id = (p_arg->>'message_id')::uuid),
          null,
          (p_arg->>'message_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('message_id', (p_arg->>'message_id')::uuid, 'edited', true));

end;
$$;

-- mcp_edit_comment: latest definition 0080_mcp_card_comment_chat_ops.sql
create or replace function public.mcp_edit_comment(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Editing is the author's alone (RLS, 0057); deletes are the
  -- role-scoped path, not edits.
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.card_comments cm where cm.id = (p_arg->>'comment_id')::uuid and cm.deleted_at is null) then
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.card_comments cm join public.cards c on c.id = cm.card_id join public.boards b on b.id = c.board_id where cm.id = (p_arg->>'comment_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'edit_comment', (select b.workspace_id from public.card_comments cm join public.cards c on c.id = cm.card_id join public.boards b on b.id = c.board_id where cm.id = (p_arg->>'comment_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  update public.card_comments
  set body = left(p_arg->>'body', 2000), edited_at = now()
  where id = (p_arg->>'comment_id')::uuid and deleted_at is null;
  if not found then perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment')); end if;
  -- The EDIT writes backlinks too: a citation added by editing a
  -- comment is a live chip — its trail row and board message must
  -- exist behind it (idempotent on the source anchor).
  perform public.log_card_mentions(left(p_arg->>'body', 2000), 'comment',
          (select c.board_id from public.cards c where c.id = (select cm.card_id from public.card_comments cm where cm.id = (p_arg->>'comment_id')::uuid)),
          (select cm.card_id from public.card_comments cm where cm.id = (p_arg->>'comment_id')::uuid),
          (p_arg->>'comment_id')::uuid);
  perform public.log_board_mentions(left(p_arg->>'body', 2000), 'comment',
          (select c.board_id from public.cards c where c.id = (select cm.card_id from public.card_comments cm where cm.id = (p_arg->>'comment_id')::uuid)),
          (select cm.card_id from public.card_comments cm where cm.id = (p_arg->>'comment_id')::uuid),
          (p_arg->>'comment_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('comment_id', (p_arg->>'comment_id')::uuid, 'edited', true));

end;
$$;

-- mcp_get_board: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_get_board(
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
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'get_board', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'board', (select to_jsonb(b) || jsonb_build_object('your_access', public.user_board_access(v_board_id)) from public.boards b where b.id = v_board_id),
      'lists', coalesce((
        select jsonb_agg(to_jsonb(l) order by l.position)
        from public.lists l where l.board_id = v_board_id
      ), '[]'::jsonb)
    )
  );

-- Legacy shape kept so existing agent flows don't break silently:
-- board + lists + cards + ALL messages in one payload. Unbounded —
-- prefer get_board + get_cards + list_board_messages.
end;
$$;

-- mcp_get_board_full: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_get_board_full(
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
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'get_board_full', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'board', (select to_jsonb(b) || jsonb_build_object('your_access', public.user_board_access(v_board_id)) from public.boards b where b.id = v_board_id),
      'lists', coalesce((
        select jsonb_agg(to_jsonb(l) order by l.position)
        from public.lists l where l.board_id = v_board_id
      ), '[]'::jsonb),
      'cards', coalesce((
        select jsonb_agg(to_jsonb(c) || jsonb_build_object(
          'tags', coalesce((
            select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name)
            from public.card_tags ct
            join public.tags t on t.id = ct.tag_id
            where ct.card_id = c.id
          ), '[]'::jsonb)
        ) order by c.position)
        from public.cards c where c.board_id = v_board_id
      ), '[]'::jsonb),
      'messages', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.id, 'user_id', m.user_id, 'body', m.body, 'seq', m.seq,
          'edited', m.edited_at is not null, 'created_at', m.created_at
        ) order by m.seq)
        from public.board_messages m
        where m.board_id = v_board_id and m.deleted_at is null
      ), '[]'::jsonb)
    )
  );

end;
$$;

-- mcp_get_card_events: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_get_card_events(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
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
        'actor_name', (select pr.display_name from public.profiles pr where pr.id = p.actor_id),
        'created_at', p.created_at, 'agent', p.agent
      ) order by p.id)
      from (
        select e.id, e.kind, e.detail, e.actor_id, e.created_at, e.agent
        from public.events e
        where e.card_id = v_card_id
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
      where e.card_id = v_card_id
        and (v_cur_key is null or e.id > v_cur_key::bigint)
      order by e.id asc
      offset v_limit limit 1
    )
  ));

end;
$$;

-- mcp_get_cards: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_get_cards(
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_list_id := (p_arg->>'list_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.lists l where l.id = v_list_id) then
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id))
       or not public.mcp_op_ok(p_ws_ops, 'get_cards', (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_num(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(to_jsonb(p) || jsonb_build_object(
        'tags', coalesce((
          select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name)
          from public.card_tags ct
          join public.tags t on t.id = ct.tag_id
          where ct.card_id = p.id
        ), '[]'::jsonb)
      ) order by p.position, p.id)
      from (
        select c.*
        from public.cards c
        where c.list_id = v_list_id
          and (v_cur_key is null or (c.position, c.id) >= (v_cur_key::double precision, v_cur_id))
        order by c.position asc, c.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select c.position::text || '|' || c.id::text
      from public.cards c
      where c.list_id = v_list_id
        and (v_cur_key is null or (c.position, c.id) >= (v_cur_key::double precision, v_cur_id))
      order by c.position asc, c.id asc
      offset v_limit limit 1
    )
  ));

end;
$$;

-- mcp_get_me: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_get_me(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'profile', (select to_jsonb(p) from public.profiles p where p.id = p_user_id),
    'status', (select to_jsonb(s) from public.user_status s where s.user_id = p_user_id)
  ));

end;
$$;

-- mcp_get_user: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_get_user(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Peers RLS: only users the caller may see resolve.
  if not exists (
    select 1 from public.profiles pr
    where pr.id = (p_arg->>'user_id')::uuid
  ) then
    perform public.orb_raise('NOT_FOUND', 'user not found or not visible', jsonb_build_object('entity', 'user'));
  end if;
  return jsonb_build_object('ok', true, 'data', (
    select jsonb_build_object(
      'id', pr.id, 'display_name', pr.display_name, 'username', pr.username,
      'email', pr.email, 'avatar_url', pr.avatar_url, 'created_at', pr.created_at
    )
    from public.profiles pr where pr.id = (p_arg->>'user_id')::uuid
  ));

end;
$$;

-- mcp_grant_board_access: latest definition 0090_mcp_access_ops_safeupdate.sql
CREATE OR REPLACE FUNCTION public.mcp_grant_board_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'grant_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The gate mirrors the board_access INSERT policy exactly (the app
  -- relies on it; the old op gate was looser, which let a viewer on a
  -- delegation-enabled board pass the check, fail the insert
  -- silently, and still send the 'granted' notifications — spoof).
  if not (
    public.user_is_workspace_admin_of_board(v_board_id)
    or (coalesce((select b.access_delegation from public.boards b where b.id = v_board_id), false)
        and public.user_board_access(v_board_id) = 'edit')
    or public.user_is_team_admin_on_board(v_board_id)
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board (needs the board''s access delegation setting with edit access, or a workspace owner/admin)', jsonb_build_object('entity', 'workspace'));
  end if;
  -- Valid subjects only: strict uuids that exist. A bogus id must
  -- never kill the op with a raw FK error.
  create temp table if not exists mcp_grant_users (user_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  create temp table if not exists mcp_grant_teams (team_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  delete from mcp_grant_users where true;  -- 0090: pg-safeupdate needs a WHERE
  insert into mcp_grant_users
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.profiles pr where pr.id = x::uuid);
  delete from mcp_grant_teams where true;  -- 0090: pg-safeupdate needs a WHERE
  insert into mcp_grant_teams
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.teams t where t.id = x::uuid);
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams)
     < jsonb_array_length(coalesce(p_arg->'user_ids', '[]'::jsonb))
       + jsonb_array_length(coalesce(p_arg->'team_ids', '[]'::jsonb)) then
    perform public.orb_raise('NOT_FOUND', 'unknown user or team in the request', jsonb_build_object('entity', 'team'));
  end if;
  -- The grants themselves (RLS-checked).
  insert into public.board_access (board_id, user_id, access)
  select v_board_id, u.user_id, 'edit' from mcp_grant_users u
  on conflict (board_id, user_id) do nothing;
  insert into public.board_team_access (board_id, team_id, access)
  select v_board_id, t.team_id, 'edit' from mcp_grant_teams t
  on conflict (board_id, team_id) do nothing;
  -- Notify ONLY what actually landed (an RLS-dropped insert must not
  -- produce fake 'granted' notifications).
  create temp table if not exists mcp_granted_ok (user_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  delete from mcp_granted_ok where true;  -- 0090: pg-safeupdate needs a WHERE
  insert into mcp_granted_ok
  select ba.user_id from public.board_access ba
  join mcp_grant_users u on u.user_id = ba.user_id
  where ba.board_id = v_board_id;
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams) > 0
     and (select count(*) from mcp_granted_ok) = 0
     and (select count(*) from public.board_team_access
          where board_id = v_board_id and team_id in (select team_id from mcp_grant_teams)) = 0 then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board', jsonb_build_object('entity', 'board'));
  end if;
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, body)
  select g.user_id, 'mention', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id,
         null, left(coalesce(p_arg->>'body', ''), 200)
  from mcp_granted_ok g;
  insert into public.notifications (user_id, kind, board_id, actor_id, subject_id)
  select g.user_id, 'access_granted', v_board_id, p_user_id, null
  from mcp_granted_ok g;
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id)
  select p_user_id, 'access_provided', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id, g.user_id
  from mcp_granted_ok g;
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_team_id, body)
  select tm.user_id, 'mention', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id,
         t.team_id, left(coalesce(p_arg->>'body', ''), 200)
  from mcp_grant_teams t
  join public.team_members tm on tm.team_id = t.team_id
  where exists (select 1 from public.board_team_access bta
                where bta.board_id = v_board_id and bta.team_id = t.team_id);
  insert into public.notifications (user_id, kind, board_id, actor_id, subject_team_id)
  select tm.user_id, 'access_granted', v_board_id, p_user_id, t.team_id
  from mcp_grant_teams t
  join public.team_members tm on tm.team_id = t.team_id
  where exists (select 1 from public.board_team_access bta
                where bta.board_id = v_board_id and bta.team_id = t.team_id);
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_team_id)
  select p_user_id, 'access_provided', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id, t.team_id
  from mcp_grant_teams t
  where exists (select 1 from public.board_team_access bta
                where bta.board_id = v_board_id and bta.team_id = t.team_id);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_board_id, 'granted_users', (select count(*) from mcp_granted_ok), 'granted_teams', (select count(*) from public.board_team_access bta where bta.board_id = v_board_id and bta.team_id in (select team_id from mcp_grant_teams))));

end;
$function$;

-- mcp_invite_member: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_invite_member(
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
  v_token text;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'invite_member', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The domain allowlist applies here exactly as in the web app.
  if exists (
    select 1 from public.workspaces w
    where w.id = v_ws and coalesce(array_length(w.invite_domains, 1), 0) > 0
  ) and not exists (
    select 1 from public.workspaces w
    where w.id = v_ws
      and lower(split_part(coalesce(p_arg->>'email', 'x@y'), '@', 2)) = any (w.invite_domains)
  ) then
    perform public.orb_raise('FORBIDDEN', 'email domain is not in this workspace''s invite allowlist', jsonb_build_object('entity', 'workspace'));
  end if;
  insert into public.workspace_invites (workspace_id, email, role, status, invited_by)
  values (v_ws, lower(coalesce(p_arg->>'email', '')),
          case when p_arg->>'role' = 'admin' then 'admin' else 'member' end,
          'pending', p_user_id)
  on conflict (workspace_id, email) do update
    set status = 'pending', role = excluded.role, invited_by = excluded.invited_by
  returning token into v_token;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('invite_path', '/invite/' || v_token));

-- ── teams ────────────────────────────────────────────────────────────
end;
$$;

-- mcp_list_board_messages: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_list_board_messages(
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
        'id', p.id, 'user_id', p.user_id, 'body', p.body, 'seq', p.seq,
        'edited', p.edited_at is not null, 'edited_at', p.edited_at, 'created_at', p.created_at,
        'agent', p.agent
      ) order by p.seq, p.id)
      from (
        select m.id, m.user_id, m.body, m.seq, m.edited_at, m.created_at, m.agent
        from public.board_messages m
        where m.board_id = v_board_id
          and m.deleted_at is null
          and (v_cur_key is null or (m.seq, m.id) >= (v_cur_key::bigint, v_cur_id))
        order by m.seq asc, m.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select m.seq::text || '|' || m.id::text
      from public.board_messages m
      where m.board_id = v_board_id
        and m.deleted_at is null
        and (v_cur_key is null or (m.seq, m.id) >= (v_cur_key::bigint, v_cur_id))
      order by m.seq asc, m.id asc
      offset v_limit limit 1
    )
  ));

end;
$$;

-- mcp_list_boards: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_list_boards(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object('id', p.id, 'name', p.name, 'workspace_id', p.workspace_id, 'updated_at', p.updated_at, 'your_access', public.user_board_access(p.id))
        order by p.updated_at desc, p.id desc
      )
      from (
        select b.id, b.name, b.workspace_id, b.updated_at
        from public.boards b
        where public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'list_boards', b.workspace_id)
          and (v_cur_key is null
               or (b.updated_at, b.id) <= (v_cur_key::timestamptz, v_cur_id))
        order by b.updated_at desc, b.id desc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select b.updated_at::text || '|' || b.id::text
      from public.boards b
      where public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'list_boards', b.workspace_id)
        and (v_cur_key is null
             or (b.updated_at, b.id) <= (v_cur_key::timestamptz, v_cur_id))
      order by b.updated_at desc, b.id desc
      offset v_limit limit 1
    )
  ));

end;
$$;

-- mcp_list_comments: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_list_comments(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_card_id uuid;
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
        'id', p.id, 'body', p.body, 'user_id', p.user_id, 'seq', p.seq,
        'edited', p.edited_at is not null, 'edited_at', p.edited_at, 'created_at', p.created_at,
        'agent', p.agent
      ) order by p.seq, p.id)
      from (
        select cm.id, cm.body, cm.user_id, cm.seq, cm.edited_at, cm.created_at, cm.agent
        from public.card_comments cm
        where cm.card_id = v_card_id
          and cm.deleted_at is null
          and (v_cur_key is null or (cm.seq, cm.id) >= (v_cur_key::bigint, v_cur_id))
        order by cm.seq asc, cm.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select cm.seq::text || '|' || cm.id::text
      from public.card_comments cm
      where cm.card_id = v_card_id
        and cm.deleted_at is null
        and (v_cur_key is null or (cm.seq, cm.id) >= (v_cur_key::bigint, v_cur_id))
      order by cm.seq asc, cm.id asc
      offset v_limit limit 1
    )
  ));

end;
$$;

-- mcp_list_notifications: latest definition 0089_mcp_fail_closed_scope.sql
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'list_notifications', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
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

-- mcp_list_pending_invites: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_list_pending_invites(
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'list_pending_invites', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Clear feedback beats a silently empty list: this is an
  -- owners/admins view.
  if public.user_workspace_role(v_ws) not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'workspace owners/admins only', jsonb_build_object('entity', 'workspace'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id, 'email', p.email, 'role', p.role, 'status', p.status,
          'invited_by', p.invited_by,
          'invited_by_name', (select pr.display_name from public.profiles pr where pr.id = p.invited_by),
          'created_at', p.created_at
        )
        order by p.created_at desc, p.id desc
      )
      from (
        select i.id, i.email, i.role, i.status, i.invited_by, i.created_at
        from public.workspace_invites i
        where i.workspace_id = v_ws
          and (v_cur_key is null or (i.created_at, i.id) <= (v_cur_key::timestamptz, v_cur_id))
        order by i.created_at desc, i.id desc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select i.created_at::text || '|' || i.id::text
      from public.workspace_invites i
      where i.workspace_id = v_ws
        and (v_cur_key is null or (i.created_at, i.id) <= (v_cur_key::timestamptz, v_cur_id))
      order by i.created_at desc, i.id desc
      offset v_limit limit 1
    )
  ));

end;
$$;

-- mcp_list_tags: latest definition 0081_mcp_board_list_tag_ops.sql
create or replace function public.mcp_list_tags(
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'list_tags', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'description', p.description, 'created_at', p.created_at
      ) order by p.created_at, p.id)
      from (
        select t.id, t.name, t.description, t.created_at
        from public.tags t
        where t.workspace_id = v_ws
          and (v_cur_key is null or (t.created_at, t.id) >= (v_cur_key::timestamptz, v_cur_id))
        order by t.created_at asc, t.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select t.created_at::text || '|' || t.id::text
      from public.tags t
      where t.workspace_id = v_ws
        and (v_cur_key is null or (t.created_at, t.id) >= (v_cur_key::timestamptz, v_cur_id))
      order by t.created_at asc, t.id asc
      offset v_limit limit 1
    )
  ));

end;
$$;

-- mcp_list_teams: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_list_teams(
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'list_teams', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'description', p.description,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'user_id', tm.user_id,
            'display_name', (select pr.display_name from public.profiles pr where pr.id = tm.user_id),
            'role', tm.role
          ) order by tm.user_id)
          from public.team_members tm where tm.team_id = p.id
        ), '[]'::jsonb)
      ) order by p.created_at, p.id)
      from (
        select t.id, t.name, t.description, t.created_at
        from public.teams t
        where t.workspace_id = v_ws and t.deactivated_at is null
          and (v_cur_key is null or (t.created_at, t.id) >= (v_cur_key::timestamptz, v_cur_id))
        order by t.created_at asc, t.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select t.created_at::text || '|' || t.id::text
      from public.teams t
      where t.workspace_id = v_ws and t.deactivated_at is null
        and (v_cur_key is null or (t.created_at, t.id) >= (v_cur_key::timestamptz, v_cur_id))
      order by t.created_at asc, t.id asc
      offset v_limit limit 1
    )
  ));

end;
$$;

-- mcp_list_workspace_members: latest definition 0083_mcp_read_ops_thin_dispatcher.sql
create or replace function public.mcp_list_workspace_members(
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'list_workspace_members', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id, 'display_name', p.display_name, 'username', p.username,
          'email', p.email, 'avatar_url', p.avatar_url,
          'workspace_role', p.role, 'member_since', p.created_at
        )
        order by p.created_at, p.id
      )
      from (
        select pr.id, pr.display_name, pr.username, pr.email, pr.avatar_url,
               wm.role, wm.created_at
        from public.workspace_members wm
        join public.profiles pr on pr.id = wm.user_id
        where wm.workspace_id = v_ws
          and (v_cur_key is null or (wm.created_at, wm.user_id) >= (v_cur_key::timestamptz, v_cur_id))
        order by wm.created_at asc, wm.user_id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select wm.created_at::text || '|' || wm.user_id::text
      from public.workspace_members wm
      where wm.workspace_id = v_ws
        and (v_cur_key is null or (wm.created_at, wm.user_id) >= (v_cur_key::timestamptz, v_cur_id))
      order by wm.created_at asc, wm.user_id asc
      offset v_limit limit 1
    )
  ));

end;
$$;

-- mcp_list_workspaces: latest definition 0089_mcp_fail_closed_scope.sql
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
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

-- mcp_mark_all_notifications_read: latest definition 0089_mcp_fail_closed_scope.sql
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'mark_all_notifications_read', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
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

-- mcp_mark_notification_read: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_mark_notification_read(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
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
  if not public.mcp_op_ok(p_ws_ops, 'mark_notification_read', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  update public.notifications set seen_at = now()
  where id = (p_arg->>'notification_id')::uuid and user_id = p_user_id;
  if not found then perform public.orb_raise('NOT_FOUND', 'notification not found', jsonb_build_object('entity', 'notification')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('notification_id', (p_arg->>'notification_id')::uuid, 'seen', true));

end;
$$;

-- mcp_mark_notification_unread: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_mark_notification_unread(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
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
  if not public.mcp_op_ok(p_ws_ops, 'mark_notification_unread', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  update public.notifications set seen_at = null
  where id = (p_arg->>'notification_id')::uuid and user_id = p_user_id;
  if not found then perform public.orb_raise('NOT_FOUND', 'notification not found', jsonb_build_object('entity', 'notification')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('notification_id', (p_arg->>'notification_id')::uuid, 'seen', false));

end;
$$;

-- mcp_merge_tags: latest definition 0088_mcp_thin_dispatcher_restore.sql
CREATE OR REPLACE FUNCTION public.mcp_merge_tags(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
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
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not exists (select 1 from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid)
     or not exists (select 1 from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid) then
    perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid))
     or not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'merge_tags', (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid))
     or not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid)
     is distinct from
     (select t.workspace_id from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid) then
    perform public.orb_raise('VALIDATION', 'cannot merge tags from different workspaces', jsonb_build_object('entity', 'workspace'));
  end if;
  -- Owners/admins: links move to the target (duplicates skipped),
  -- the source tag disappears.
  if (p_arg->>'source_tag_id')::uuid = (p_arg->>'target_tag_id')::uuid then
    perform public.orb_raise('VALIDATION', 'source and target are the same tag', jsonb_build_object('entity', 'tag'));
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
  if not found then perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('target_tag_id', (p_arg->>'target_tag_id')::uuid, 'merged_tag_id', (p_arg->>'source_tag_id')::uuid, 'cards_moved', v_count));

end;
$function$;

-- mcp_move_card: latest definition 0080_mcp_card_comment_chat_ops.sql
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
  v_title    text;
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
  into v_board_id, v_list_id, v_title, v_resolved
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
  -- Timeline: only when the card actually changed lists (same noise
  -- filter as the app).
  if v_list_id is distinct from (p_arg->>'list_id')::uuid then
    perform         public.log_event(p_user_id, 'moved', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
      'from', v_title,
      'to', (select l.name from public.lists l where l.id = (p_arg->>'list_id')::uuid)
    ));      end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_card_id, 'list_id', (p_arg->>'list_id')::uuid, 'position', v_pos));

end;
$$;

-- mcp_post_board_message: latest definition 0080_mcp_card_comment_chat_ops.sql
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
  v_new_id   uuid;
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
       or not public.mcp_op_ok(p_ws_ops, 'post_board_message', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- Board chat needs edit access (card comments are open to viewers).
  if public.user_board_access(v_board_id) = 'view' then
    perform public.orb_raise('READ_ONLY', 'Board chat: read-only — you only have VIEW access to this board. Card comments still work; posting to the board chat does not.', jsonb_build_object('entity', 'board'));
  end if;
  insert into public.board_messages (board_id, user_id, body, seq)
  values (v_board_id, p_user_id, left(p_arg->>'body', 4000),
          public.allocate_chat_seq('board_message', v_board_id))
  returning id into v_new_id;
  -- Mention delivery: same as add_comment.
  insert into public.notifications (user_id, kind, board_id, actor_id, body)
  select distinct on (x) x::uuid, 'mention', v_board_id, p_user_id,
         left(p_arg->>'body', 200)
  from regexp_matches(p_arg->>'body', '\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m,
       unnest(array[m[1]]) as x
  where x::uuid is distinct from p_user_id
    and (
      exists (select 1 from public.board_access ba
              where ba.board_id = v_board_id and ba.user_id = x::uuid)
      or exists (select 1 from public.boards b
                 join public.workspace_members wm on wm.workspace_id = b.workspace_id
                 where b.id = v_board_id and wm.user_id = x::uuid
                   and (wm.role in ('owner','admin') or b.owner_id = x::uuid))
      or exists (select 1 from public.team_members tm
                 join public.board_team_access bta on bta.team_id = tm.team_id
                 where bta.board_id = v_board_id and tm.user_id = x::uuid)
    );
  insert into public.notifications (user_id, kind, board_id, actor_id, body)
  select distinct tm.user_id, 'mention', v_board_id, p_user_id,
         left(p_arg->>'body', 200)
  from regexp_matches(p_arg->>'body', '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  join public.team_members tm on tm.team_id = m[1]::uuid
  where tm.user_id is distinct from p_user_id
    and (
      exists (select 1 from public.board_access ba
              where ba.board_id = v_board_id and ba.user_id = tm.user_id)
      or exists (select 1 from public.boards b
                 join public.workspace_members wm on wm.workspace_id = b.workspace_id
                 where b.id = v_board_id and wm.user_id = tm.user_id
                   and (wm.role in ('owner','admin') or b.owner_id = tm.user_id))
      or exists (select 1 from public.team_members tm2
                 join public.board_team_access bta on bta.team_id = tm2.team_id
                 where bta.board_id = v_board_id and tm2.user_id = tm.user_id)
    );
  -- Mention backlinks: every card the message cites gets a row in
  -- its own trail ("mentioned this in the #Board chat").
  perform public.log_card_mentions(p_arg->>'body', 'chat', v_board_id, null, v_new_id);
  -- Board backlinks: boards cited in the message get a message in
  -- their own chat.
  perform public.log_board_mentions(p_arg->>'body', 'chat', v_board_id, null, v_new_id);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('message_id', v_new_id));

end;
$$;

-- mcp_remove_team_member: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_remove_team_member(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = (p_arg->>'team_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'remove_team_member', (select t.workspace_id from public.teams t where t.id = (p_arg->>'team_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  delete from public.team_members
  where team_id = (p_arg->>'team_id')::uuid and user_id = (p_arg->>'user_id')::uuid;
  if not found then perform public.orb_raise('NOT_FOUND', 'member not found or no access', jsonb_build_object('entity', 'member')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('team_id', (p_arg->>'team_id')::uuid, 'user_id', (p_arg->>'user_id')::uuid, 'removed', true));

end;
$$;

-- mcp_rename_board: latest definition 0081_mcp_board_list_tag_ops.sql
create or replace function public.mcp_rename_board(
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
       or not public.mcp_op_ok(p_ws_ops, 'rename_board', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  update public.boards set name = left(p_arg->>'name', 80) where id = v_board_id;
  if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Board'), jsonb_build_object('entity', 'board')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_board_id, 'name', left(p_arg->>'name', 80)));

end;
$$;

-- mcp_rename_list: latest definition 0081_mcp_board_list_tag_ops.sql
create or replace function public.mcp_rename_list(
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
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.lists l where l.id = v_list_id) then
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  select l.board_id into v_board_id from public.lists l where l.id = v_list_id;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id))
       or not public.mcp_op_ok(p_ws_ops, 'rename_list', (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  update public.lists set name = left(p_arg->>'name', 80) where id = v_list_id;
  if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_list_id, 'name', left(p_arg->>'name', 80)));

end;
$$;

-- mcp_rename_tag: latest definition 0081_mcp_board_list_tag_ops.sql
create or replace function public.mcp_rename_tag(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'tag_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'rename_tag', (select t.workspace_id from public.tags t where t.id = (p_arg->>'tag_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Owners/admins only (tags_update_admin policy).
  if nullif(p_arg->>'name', '') is null then perform public.orb_raise('VALIDATION', 'tag name cannot be empty', jsonb_build_object('entity', 'tag')); end if;
  update public.tags set name = lower(left(btrim(p_arg->>'name'), 24))
  where id = (p_arg->>'tag_id')::uuid;
  if not found then perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('tag_id', (p_arg->>'tag_id')::uuid, 'name', lower(left(btrim(p_arg->>'name'), 24))));

end;
$$;

-- mcp_request_board_access: latest definition 0090_mcp_access_ops_safeupdate.sql
CREATE OR REPLACE FUNCTION public.mcp_request_board_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_ws uuid;
  v_count int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'request_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if v_ws is null then perform public.orb_raise('NOT_FOUND', 'board not found', jsonb_build_object('entity', 'board')); end if;
  -- Valid subjects only (strict uuids that exist as profiles/teams).
  create temp table if not exists mcp_req_subjects (kind text, subject uuid, primary key (kind, subject)) on commit preserve rows;
  delete from mcp_req_subjects where true;  -- 0090: pg-safeupdate needs a WHERE
  insert into mcp_req_subjects
  select 'user', x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.profiles pr where pr.id = x::uuid);
  insert into mcp_req_subjects
  select 'team', x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.teams t where t.id = x::uuid);
  if (select count(*) from mcp_req_subjects)
     < jsonb_array_length(coalesce(p_arg->'user_ids', '[]'::jsonb))
       + jsonb_array_length(coalesce(p_arg->'team_ids', '[]'::jsonb)) then
    perform public.orb_raise('NOT_FOUND', 'unknown user or team in the request', jsonb_build_object('entity', 'team'));
  end if;
  -- Ask every workspace owner/admin except the caller, per subject —
  -- but only when a PENDING request for the same (board, subject)
  -- doesn't already exist (repeat calls must not spam).
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body)
  select wm.user_id, 'access_request', nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id,
         case when rs.kind = 'user' then rs.subject else null end,
         case when rs.kind = 'team' then rs.subject else null end,
         left(coalesce(p_arg->>'body', ''), 200)
  from public.workspace_members wm
  cross join mcp_req_subjects rs
  where wm.workspace_id = v_ws
    and wm.role in ('owner', 'admin')
    and wm.user_id <> p_user_id
    and not public.access_request_pending(
      v_board_id,
      case when rs.kind = 'user' then rs.subject end,
      case when rs.kind = 'team' then rs.subject end
    );
  -- 'asked' is what THIS call actually sent, not the admin count.
  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('asked', v_count));

end;
$function$;

-- mcp_resolve_access_request: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_resolve_access_request(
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
  v_dismissed jsonb;
  v_askers uuid[];
  v_cards uuid[];
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'resolve_access_request', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if not public.user_is_workspace_admin_of_board(v_board_id) then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners and admins can resolve access requests', jsonb_build_object('entity', 'workspace'));
  end if;
  -- Guarded SECURITY DEFINER helper dismisses the pending requests
  -- (cross-user notification writes) and reports the askers.
  v_dismissed := public.mcp_dismiss_access_requests(
    v_board_id,
    case when p_arg ? 'user_id' then (p_arg->>'user_id')::uuid else null end,
    case when p_arg ? 'team_id' then (p_arg->>'team_id')::uuid else null end
  );
  v_askers := coalesce((
    select array_agg(a::uuid)
    from jsonb_array_elements_text(v_dismissed->'askers') as a
  ), '{}'::uuid[]);
  v_cards := coalesce((
    select array_agg(c::uuid)
    from jsonb_array_elements_text(v_dismissed->'cards') as c
  ), '{}'::uuid[]);
  if p_arg->>'grant' = 'true' then
    if p_arg ? 'user_id' then
      insert into public.board_access (board_id, user_id, access)
      values (v_board_id, (p_arg->>'user_id')::uuid, 'edit')
      on conflict (board_id, user_id) do nothing;
      insert into public.notifications (user_id, kind, board_id, actor_id, subject_id)
      values ((p_arg->>'user_id')::uuid, 'access_granted', v_board_id, p_user_id, null);
    else
      insert into public.board_team_access (board_id, team_id, access)
      values (v_board_id, (p_arg->>'team_id')::uuid, 'edit')
      on conflict (board_id, team_id) do nothing;
      insert into public.notifications (user_id, kind, board_id, actor_id, subject_team_id)
      select tm.user_id, 'access_granted', v_board_id, p_user_id, (p_arg->>'team_id')::uuid
      from public.team_members tm where tm.team_id = (p_arg->>'team_id')::uuid;
    end if;
  end if;
  -- Every asker learns the outcome.
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id)
  select a, case when p_arg->>'grant' = 'true' then 'access_provided' else 'access_denied' end,
         nullif(p_arg->>'card_id','')::uuid, v_board_id, p_user_id,
         case when p_arg ? 'user_id' then (p_arg->>'user_id')::uuid else null end,
         case when p_arg ? 'team_id' then (p_arg->>'team_id')::uuid else null end
  from unnest(v_askers) as a;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_board_id, 'granted', (p_arg->>'grant')::boolean, 'user_id', nullif(p_arg->>'user_id','')::uuid, 'team_id', nullif(p_arg->>'team_id','')::uuid, 'askers_notified', coalesce(array_length(v_askers, 1), 0)));
end;
$$;

-- mcp_resolve_card: latest definition 0080_mcp_card_comment_chat_ops.sql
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
  perform public.resolve_card(v_card_id);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_card_id, 'resolved', true));

end;
$$;

-- mcp_search: latest definition 0096_search_card_number.sql
create or replace function public.mcp_search(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_query text;
  v_type text;
  v_author uuid;
  v_team uuid;
  v_tag uuid;
  v_board_id uuid;
  v_from timestamptz;
  v_to timestamptz;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
  v_page jsonb;
  -- card-number lookup (card #237)
  v_n int;         -- the number the query names; null = a text query
  v_cur_rank int;  -- the cursor's rank block: 0 = exact number matches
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
  -- Parse and normalize the filters.
  v_query := nullif(btrim(coalesce(p_arg->>'query', '')), '');
  -- A bare integer or #N is a card-number lookup (card #237): the number
  -- matches the cards carrying it — ranked first below — while the
  -- canonical digits remain the text pattern, so titles, bodies and
  -- board names containing them still match, and #004 and 4 search alike.
  -- Past the int4 column no card can carry the value, so it stays text.
  v_n := null;
  if v_query ~ '^#?[0-9]+$' then
    begin
      v_n := regexp_replace(v_query, '^#', '')::int;
    exception when numeric_value_out_of_range then
      v_n := null;
    end;
  end if;
  if v_n is not null then
    v_query := v_n::text;
  end if;
  v_query := case when v_query is null then null
                  else replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') end;
  v_type   := nullif(p_arg->>'type', '');
  if v_type is not null and v_type not in ('card', 'comment', 'message', 'board', 'all') then
    perform public.orb_raise('VALIDATION', 'type must be one of card, comment, message, board, all', jsonb_build_object('entity', 'board'));
  end if;
  v_author := nullif(p_arg->>'author_id', '')::uuid;
  v_team   := nullif(p_arg->>'team_id', '')::uuid;
  v_tag    := nullif(p_arg->>'tag_id', '')::uuid;
  v_board_id := nullif(p_arg->>'board_id', '')::uuid;
  begin
    v_from := nullif(p_arg->>'from', '')::timestamptz;
    v_to   := nullif(p_arg->>'to', '')::timestamptz;
  exception when others then
    perform public.orb_raise('VALIDATION', 'invalid from/to — use ISO 8601 dates');
  end;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  -- Number-query cursors carry the rank as a third segment: page 2 must
  -- neither drop text matches whose created_at sorts before the number
  -- block nor resurface number rows page 1 already returned, and a
  -- cursor without the block cannot say which side of the boundary it
  -- sits on — so it is rejected, not guessed. Text queries rank every
  -- row alike and keep the classic two-segment cursor (rank a constant
  -- 0).
  if v_cur is not null then
    begin
      v_cur_rank := nullif(split_part(v_cur, '|', 3), '')::int;
    exception when others then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end;
    if v_n is not null and coalesce(v_cur_rank, -1) not in (0, 1) then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end if;
  end if;
  if v_n is null then
    v_cur_rank := 0;
  end if;
  select coalesce(jsonb_agg(to_jsonb(p)
             -- exact number matches first (card #237), then the rest newest
             order by (case when v_n is null or p.type = 'card' and p.number = v_n then 0 else 1 end),
                      p.created_at desc, p.id desc), '[]'::jsonb) into v_page
  from (
    select * from (
      -- cards
      select 'card' as type, c.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, null::text as body,
             c.created_by as author_id, c.priority, c.created_at
      from public.cards c
      where (v_type is null or v_type = 'all' or v_type = 'card')
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null
             or (v_n is not null and c.number = v_n)
             or c.title ilike '%' || v_query || '%'
             or c.description ilike '%' || v_query || '%')
        and (v_author is null or c.created_by = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = c.created_by))
        and (v_tag is null or exists (
               select 1 from public.card_tags ct where ct.card_id = c.id and ct.tag_id = v_tag))
        and (nullif(p_arg->>'priority', '') is null or c.priority = p_arg->>'priority')
        and (v_from is null or c.created_at >= v_from)
        and (v_to is null or c.created_at <= v_to)
      union all
      -- card comments
      select 'comment' as type, cm.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, cm.body as body,
             cm.user_id as author_id, null::text as priority, cm.created_at
      from public.card_comments cm
      join public.cards c on c.id = cm.card_id
      where cm.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'comment')
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null or cm.body ilike '%' || v_query || '%')
        and (v_author is null or cm.user_id = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = cm.user_id))
        and (v_from is null or cm.created_at >= v_from)
        and (v_to is null or cm.created_at <= v_to)
      union all
      -- board messages
      select 'message' as type, m.id, m.board_id, null::int as number,
             (select b.name from public.boards b where b.id = m.board_id) as board_name,
             null::text as title, m.body as body,
             m.user_id as author_id, null::text as priority, m.created_at
      from public.board_messages m
      where m.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = m.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'message')
        and (v_board_id is null or m.board_id = v_board_id)
        and (v_query is null or m.body ilike '%' || v_query || '%')
        and (v_author is null or m.user_id = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = m.user_id))
        and (v_from is null or m.created_at >= v_from)
        and (v_to is null or m.created_at <= v_to)
      union all
      -- boards by name
      select 'board' as type, b.id, b.id as board_id, null::int as number,
             b.name as board_name,
             null::text as title, null::text as body,
             b.owner_id as author_id, null::text as priority, b.updated_at as created_at
      from public.boards b
      where (v_type is null or v_type = 'all' or v_type = 'board')
        and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', b.workspace_id)
        and (v_board_id is null or b.id = v_board_id)
        and (v_query is null or b.name ilike '%' || v_query || '%')
        and (v_author is null or b.owner_id = v_author)
        and (v_from is null or b.updated_at >= v_from)
        and (v_to is null or b.updated_at <= v_to)
    ) u
    where (v_cur_key is null
           -- keyset across the rank boundary: rows in a later block, or
           -- rows in the cursor's block that sort after the cursor row
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) > v_cur_rank
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) = v_cur_rank
              and (u.created_at, u.id) <= (v_cur_key::timestamptz, v_cur_id))
    order by (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end),
             u.created_at desc, u.id desc
    limit v_limit + 1
  ) p;
  -- One extra row was fetched: it only decides whether there is a
  -- next page (and seeds the cursor); it is not returned.
  if jsonb_array_length(v_page) > v_limit then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'items', (select jsonb_agg(t.x order by t.i)
                from jsonb_array_elements(v_page) with ordinality as t(x, i)
                where t.i <= v_limit),
      'next_cursor', (v_page -> v_limit ->> 'created_at') || '|' || (v_page -> v_limit ->> 'id')
        -- number queries append the rank segment (see the cursor parse)
        || case when v_n is null then ''
                else '|' || (case when (v_page -> v_limit ->> 'type') = 'card'
                                       and coalesce((v_page -> v_limit ->> 'number')::int, -1) = v_n
                                  then '0' else '1' end)
                end
    ));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', v_page, 'next_cursor', null));

-- ── boards ──────────────────────────────────────────────────────────
end;
$function$;

-- mcp_set_status: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_set_status(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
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
  if not public.mcp_op_ok(p_ws_ops, 'set_status', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  insert into public.user_status (user_id, emoji, label, dnd, updated_at)
  values (p_user_id, nullif(p_arg->>'emoji', ''),
          left(coalesce(p_arg->>'label', ''), 60),
          coalesce((p_arg->>'dnd')::boolean, false), now())
  on conflict (user_id) do update
    set emoji = excluded.emoji,
        label = excluded.label,
        dnd = excluded.dnd,
        updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('emoji', nullif(p_arg->>'emoji', ''), 'label', left(coalesce(p_arg->>'label', ''), 60), 'dnd', coalesce((p_arg->>'dnd')::boolean, false)));

end;
$$;

-- mcp_unresolve_card: latest definition 0080_mcp_card_comment_chat_ops.sql
create or replace function public.mcp_unresolve_card(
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
       or not public.mcp_op_ok(p_ws_ops, 'unresolve_card', (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return public.unresolve_card(v_card_id);

-- ── comments + board chat ────────────────────────────────────────────
end;
$$;

-- mcp_update_board: latest definition 0081_mcp_board_list_tag_ops.sql
create or replace function public.mcp_update_board(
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
       or not public.mcp_op_ok(p_ws_ops, 'update_board', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'name' then
    update public.boards set name = left(p_arg->>'name', 80) where id = v_board_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Board'), jsonb_build_object('entity', 'board')); end if;
    perform public.log_event(p_user_id, 'board.renamed', 'board', v_board_id, v_board_id, null,
                             jsonb_build_object('name', p_arg->>'name'));
  end if;
  if p_arg ? 'description' then
    update public.boards set description = left(p_arg->>'description', 4000) where id = v_board_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Board'), jsonb_build_object('entity', 'board')); end if;
  end if;
  -- Access delegation is gated like the app: workspace owners/admins only.
  if p_arg ? 'access_delegation' then
    if not exists (
      select 1 from public.boards b
      join public.workspace_members wm on wm.workspace_id = b.workspace_id and wm.user_id = p_user_id
      where b.id = v_board_id and wm.role in ('owner', 'admin')
    ) then
      perform public.orb_raise('FORBIDDEN', 'only workspace owners and admins can change who may grant board access', jsonb_build_object('entity', 'workspace'));
    end if;
    update public.boards set access_delegation = (p_arg->>'access_delegation')::boolean
    where id = v_board_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Board'), jsonb_build_object('entity', 'board')); end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_board_id) || coalesce((select jsonb_build_object('name', b.name, 'description', b.description, 'access_delegation', b.access_delegation) from public.boards b where b.id = v_board_id), '{}'::jsonb));

end;
$$;

-- mcp_update_card: latest definition 0080_mcp_card_comment_chat_ops.sql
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
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- Capture the BEFORE state: timeline diffs read "from -> to"
  -- (same events the web app logs).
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
              jsonb_build_object('from', v_title, 'to', left(p_arg->>'title', 200)));        end if;
  end if;
  if p_arg ? 'description' then
    update public.cards set description = left(p_arg->>'description', 8000) where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    if left(p_arg->>'description', 8000) is distinct from v_desc then
      perform public.log_event(p_user_id, 'description', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', v_desc, 'to', left(p_arg->>'description', 8000)));          -- Mention backlinks: cards cited in the new description get a
      -- 'mentioned' row in their own trail (the host card is the
      -- dedupe anchor).
      perform public.log_card_mentions(left(p_arg->>'description', 8000), 'description', v_board_id, v_card_id, v_card_id);
      -- Board backlinks: boards cited in the description get a
      -- message in their own chat.
      perform public.log_board_mentions(left(p_arg->>'description', 8000), 'description', v_board_id, v_card_id, v_card_id);
    end if;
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
              jsonb_build_object('from', nullif(v_prio, ''), 'to', nullif(p_arg->>'priority', '')));        end if;
  end if;
  -- Tags: replace the linked set (the tags themselves are shared rows).
  if p_arg ? 'tag_ids' then
    select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
    if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
    select coalesce(array_agg(ct.tag_id order by ct.tag_id), '{}'::uuid[]) into v_prev
    from public.card_tags ct where ct.card_id = v_card_id;
    delete from public.card_tags where card_id = v_card_id;
    insert into public.card_tags (card_id, tag_id)
    select v_card_id, x::uuid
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
      ));        end if;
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
    select v_card_id, x::uuid
    from jsonb_array_elements_text(p_arg->'assignees') as x
    where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    -- The app notifies people newly assigned; MCP does the same.
    insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
    select a.user_id, 'assignment', v_card_id, v_board_id, p_user_id, null
    from public.card_assignees a
    where a.card_id = v_card_id
      and not (a.user_id = any (v_prev));
    -- Timeline: who got assigned / unassigned — ids + name snapshots
    -- (0058: chips resolve the CURRENT name by id; the snapshot is
    -- the fallback when the person is gone). Only logged when the
    -- replace actually changed the set (same noise filter as the
    -- web writer).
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
          select jsonb_agg(jsonb_build_object('id', a.user_id, 'name', pr.display_name) order by a.user_id)
          from public.card_assignees a
          join public.profiles pr on pr.id = a.user_id
          where a.card_id = v_card_id and not (a.user_id = any (v_prev))
        ), '[]'::jsonb),
        'removed', coalesce((
          select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.display_name) order by pr.id)
          from public.profiles pr
          where pr.id = any (v_prev)
            and not exists (
              select 1 from public.card_assignees a
              where a.card_id = v_card_id and a.user_id = pr.id
            )
        ), '[]'::jsonb)
      ));        end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_card_id) || coalesce((select jsonb_build_object('title', c.title, 'priority', c.priority, 'description', c.description) from public.cards c where c.id = v_card_id), '{}'::jsonb));

end;
$$;

-- mcp_update_list: latest definition 0081_mcp_board_list_tag_ops.sql
create or replace function public.mcp_update_list(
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
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.lists l where l.id = v_list_id) then
    perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list'));
  end if;
  select l.board_id into v_board_id from public.lists l where l.id = v_list_id;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_list', (select b.workspace_id from public.lists l join public.boards b on b.id = l.board_id where l.id = v_list_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'name' then
    update public.lists set name = left(p_arg->>'name', 80) where id = v_list_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list')); end if;
  end if;
  if p_arg ? 'description' then
    update public.lists set description = left(p_arg->>'description', 2000) where id = v_list_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'List'), jsonb_build_object('entity', 'list')); end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('list_id', v_list_id) || coalesce((select jsonb_build_object('name', l.name, 'description', l.description) from public.lists l where l.id = v_list_id), '{}'::jsonb));

end;
$$;

-- mcp_update_me: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_update_me(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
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
  if not public.mcp_op_ok(p_ws_ops, 'update_me', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  -- The app's profile edit: display name only (avatar is a file upload).
  if p_arg ? 'display_name' then
    if nullif(btrim(p_arg->>'display_name'), '') is null then
      perform public.orb_raise('VALIDATION', 'display name cannot be empty');
    end if;
    update public.profiles set display_name = left(btrim(p_arg->>'display_name'), 80)
    where id = p_user_id;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('display_name', (select display_name from public.profiles where id = p_user_id)));

end;
$$;

-- mcp_update_team: latest definition 0082_mcp_workspace_team_access_ops.sql
create or replace function public.mcp_update_team(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_new_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_new_id := (p_arg->>'team_id')::uuid;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_new_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_team', (select t.workspace_id from public.teams t where t.id = v_new_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'name' then
    if nullif(p_arg->>'name', '') is null then
      perform public.orb_raise('VALIDATION', 'team name cannot be empty', jsonb_build_object('entity', 'team'));
    end if;
    update public.teams set name = left(p_arg->>'name', 60) where id = v_new_id;
    if not found then perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team')); end if;
  end if;
  if p_arg ? 'description' then
    update public.teams set description = left(p_arg->>'description', 500) where id = v_new_id;
    if not found then perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team')); end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('team_id', v_new_id) || coalesce((select jsonb_build_object('name', t.name, 'description', t.description) from public.teams t where t.id = v_new_id), '{}'::jsonb));

end;
$$;

-- mcp_exec: latest definition 0089_mcp_fail_closed_scope.sql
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
      perform public.orb_raise('VALIDATION', 'unknown op', jsonb_build_object('op', p_op));
  end case;
end;
$function$;

-- mcp_dismiss_access_requests: latest definition 0046_workspace_scope.sql
create or replace function public.mcp_dismiss_access_requests(
  p_board_id uuid,
  p_user_id uuid,
  p_team_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_askers uuid[];
  v_cards  uuid[];
begin
  if not exists (
    select 1 from public.boards b
    join public.workspace_members wm on wm.workspace_id = b.workspace_id
    where b.id = p_board_id
      and wm.user_id = auth.uid()
      and wm.role in ('owner', 'admin')
  ) then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners and admins can resolve access requests', jsonb_build_object('entity', 'workspace'));
  end if;
  select coalesce(array_agg(distinct n.actor_id) filter (where n.actor_id is not null), '{}'::uuid[]),
         coalesce(array_agg(distinct n.card_id) filter (where n.card_id is not null), '{}'::uuid[])
  into v_askers, v_cards
  from public.notifications n
  where n.kind = 'access_request' and n.board_id = p_board_id and n.seen_at is null
    and ((p_user_id is not null and n.subject_id = p_user_id)
      or (p_team_id is not null and n.subject_team_id = p_team_id));
  delete from public.notifications n
  where n.kind = 'access_request' and n.board_id = p_board_id and n.seen_at is null
    and ((p_user_id is not null and n.subject_id = p_user_id)
      or (p_team_id is not null and n.subject_team_id = p_team_id));
  return jsonb_build_object('askers', to_jsonb(v_askers), 'cards', to_jsonb(v_cards));
end;
$$;

-- accept_workspace_invite: latest definition 0004_workspaces.sql
create or replace function public.accept_workspace_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_workspace uuid;
  v_role      text;
  v_email     text;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'not signed in');
  end if;

  select workspace_id, role, email
    into v_workspace, v_role, v_email
  from public.workspace_invites
  where token = p_token
    and status = 'pending';

  if v_workspace is null then
    perform public.orb_raise('NOT_FOUND', 'invite not found, revoked, or already used', jsonb_build_object('entity', 'invite'));
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_workspace, auth.uid(), v_role)
  on conflict (workspace_id, user_id) do nothing;

  update public.workspace_invites
     set status = 'accepted'
   where token = p_token;

  return v_workspace;
end;
$$;

-- delete_board_message: latest definition 0057_chat_delete_tombstones.sql
create or replace function public.delete_board_message(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board  uuid;
  v_author uuid;
  v_role   text;
  v_team   uuid;
begin
  select m.board_id, m.user_id into v_board, v_author
  from public.board_messages m
  where m.id = p_id and m.deleted_at is null
  for update;
  if not found then perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message')); end if;

  if v_author = auth.uid() then
    v_role := 'author';
  elsif public.user_workspace_role((select b.workspace_id from public.boards b where b.id = v_board)) = 'owner' then
    v_role := 'owner';
  elsif public.user_workspace_role((select b.workspace_id from public.boards b where b.id = v_board)) = 'admin' then
    v_role := 'admin';
  elsif exists (
    select 1
    from public.board_team_access bta
    join public.team_members tm
      on tm.team_id = bta.team_id
     and tm.user_id = auth.uid()
     and tm.role = 'admin'
    where bta.board_id = v_board
      and bta.access = 'edit'
  ) then
    v_role := 'team_admin';
    select bta.team_id into v_team
    from public.board_team_access bta
    join public.team_members tm
      on tm.team_id = bta.team_id
     and tm.user_id = auth.uid()
     and tm.role = 'admin'
    where bta.board_id = v_board
      and bta.access = 'edit'
    order by bta.team_id
    limit 1;
  else
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;

  update public.board_messages
  set deleted_at = now(),
      deleted_by = auth.uid(),
      deleted_as = v_role,
      deleted_as_team_id = v_team
  where id = p_id;
  return jsonb_build_object('deleted', true, 'deleted_as', v_role);
end;
$$;

-- delete_comment: latest definition 0057_chat_delete_tombstones.sql
create or replace function public.delete_comment(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board  uuid;
  v_author uuid;
  v_role   text;
  v_team   uuid;
begin
  select c.board_id, cm.user_id into v_board, v_author
  from public.card_comments cm
  join public.cards c on c.id = cm.card_id
  where cm.id = p_id and cm.deleted_at is null
  for update of cm;
  if not found then perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment')); end if;

  if v_author = auth.uid() then
    v_role := 'author';
  elsif public.user_workspace_role((select b.workspace_id from public.boards b where b.id = v_board)) = 'owner' then
    v_role := 'owner';
  elsif public.user_workspace_role((select b.workspace_id from public.boards b where b.id = v_board)) = 'admin' then
    v_role := 'admin';
  elsif exists (
    select 1
    from public.board_team_access bta
    join public.team_members tm
      on tm.team_id = bta.team_id
     and tm.user_id = auth.uid()
     and tm.role = 'admin'
    where bta.board_id = v_board
      and bta.access = 'edit'
  ) then
    v_role := 'team_admin';
    select bta.team_id into v_team
    from public.board_team_access bta
    join public.team_members tm
      on tm.team_id = bta.team_id
     and tm.user_id = auth.uid()
     and tm.role = 'admin'
    where bta.board_id = v_board
      and bta.access = 'edit'
    order by bta.team_id
    limit 1;
  else
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;

  update public.card_comments
  set deleted_at = now(),
      deleted_by = auth.uid(),
      deleted_as = v_role,
      deleted_as_team_id = v_team
  where id = p_id;
  return jsonb_build_object('deleted', true, 'deleted_as', v_role);
end;
$$;

-- purge_board: latest definition 0094_definer_permission_checks.sql
create or replace function public.purge_board(p_board_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws    uuid;
  v_owner uuid;
  v_cards bigint;
begin
  if p_board_id is null or auth.uid() is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  select b.workspace_id, b.owner_id into v_ws, v_owner
  from public.boards b where b.id = p_board_id;
  if v_ws is null then perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board')); end if;
  if v_owner is distinct from auth.uid()
     and coalesce(public.user_workspace_role(v_ws), '') not in ('owner', 'admin') then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;

  select count(*) into v_cards from public.cards c where c.board_id = p_board_id;

  perform set_config('orbit.purge', 'on', true);
  delete from public.boards where id = p_board_id;
  if not found then perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board')); end if;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'board_id', p_board_id, 'purged', true, 'cards_deleted', v_cards
  ));
end;
$$;

-- purge_workspace_boards: latest definition 0085_rebrand_orbit.sql
create or replace function public.purge_workspace_boards(p_workspace_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_boards bigint;
  v_cards   bigint;
begin
  if p_workspace_id is null then perform public.orb_raise('NOT_FOUND', 'workspace not found', jsonb_build_object('entity', 'workspace')); end if;
  if public.user_workspace_role(p_workspace_id) is distinct from 'owner' then
    perform public.orb_raise('NOT_FOUND', 'workspace not found or no access', jsonb_build_object('entity', 'workspace'));
  end if;

  select count(*), count(c.id) into v_boards, v_cards
  from public.boards b
  left join public.cards c on c.board_id = b.id
  where b.workspace_id = p_workspace_id;

  if v_boards = 0 then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'boards_purged', 0, 'cards_deleted', 0));
  end if;

  perform set_config('orbit.purge', 'on', true);
  delete from public.boards where workspace_id = p_workspace_id;

  -- A workspace-wide purge reaches everyone: each member (except the
  -- actor) learns what disappeared on their next dashboard visit.
  insert into public.notifications (user_id, kind, actor_id, body)
  select wm.user_id, 'workspace_purged', auth.uid(),
         'purged every board in this workspace — ' || v_boards || ' board' ||
         case when v_boards = 1 then '' else 's' end || ' and ' || v_cards ||
         ' card' || case when v_cards = 1 then '' else 's' end || ' removed permanently'
  from public.workspace_members wm
  where wm.workspace_id = p_workspace_id
    and wm.user_id is distinct from auth.uid();

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'boards_purged', v_boards, 'cards_deleted', v_cards));
end;
$$;

-- resolve_card: latest definition 0076_events_writer_cutover.sql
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
  if v_board is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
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

-- save_push_subscription: latest definition 0087_enable_missing_rls.sql
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'not signed in');
  end if;
  if coalesce(p_endpoint, '') = '' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    perform public.orb_raise('VALIDATION', 'incomplete push subscription', jsonb_build_object('entity', 'push_subscription'));
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end;
$$;

-- unresolve_card: latest definition 0076_events_writer_cutover.sql
CREATE OR REPLACE FUNCTION public.unresolve_card(p_card_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board    uuid;
  v_list     uuid;
  v_user     uuid := auth.uid();
  v_pos      double precision;
  v_below    double precision;
  v_above    double precision;
  v_list_gone boolean := false;
begin
  if p_card_id is null or v_user is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  select c.board_id, c.list_id into v_board, v_list
  from public.cards c
  where c.id = p_card_id and c.resolved_at is not null;
  if v_board is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  if public.user_board_access(v_board) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;

  if not exists (select 1 from public.lists l where l.id = v_list) then
    -- Legacy rows only (lists refuse to delete while holding cards now):
    -- fall back to the board's first list — and SAY SO in the trail.
    v_list_gone := true;
    select l.id into v_list from public.lists l
    where l.board_id = v_board
    order by l.position asc
    limit 1;
    if v_list is null then
      perform public.orb_raise('PRECONDITION', 'the board has no lists to restore this card to', jsonb_build_object('entity', 'board'));
    end if;
    v_pos := public.allocate_card_position(v_list);
  else
    -- Position healing: the old slot may collide with neighbors that
    -- moved while the card was hidden. Fractional positions let us take
    -- the exact midpoint of the current neighbors.
    select c.position into v_pos from public.cards c where c.id = p_card_id;
    if exists (
      select 1 from public.cards c
      where c.list_id = v_list
        and c.id <> p_card_id
        and c.resolved_at is null
        and c.position = v_pos
    ) then
      select max(c.position) into v_below from public.cards c
      where c.list_id = v_list and c.id <> p_card_id
        and c.resolved_at is null and c.position < v_pos;
      select min(c.position) into v_above from public.cards c
      where c.list_id = v_list and c.id <> p_card_id
        and c.resolved_at is null and c.position > v_pos;
      v_pos := (coalesce(v_below, v_pos - 1) + coalesce(v_above, v_pos + 1)) / 2;
    end if;
  end if;

  update public.cards
  set resolved_at = null, resolved_by = null, list_id = v_list, position = v_pos
  where id = p_card_id;
  perform public.log_event(v_user, 'unresolved', 'card', p_card_id, v_board, p_card_id, '{}'::jsonb);
  if v_list_gone then
    perform public.log_event(v_user, 'moved', 'card', p_card_id, v_board, p_card_id, jsonb_build_object(
      'to', (select l.name from public.lists l where l.id = v_list),
      'reason', 'previous list deleted'
    ));
  end if;
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('card_id', p_card_id, 'resolved', false, 'list_id', v_list));
end;
$function$

;
