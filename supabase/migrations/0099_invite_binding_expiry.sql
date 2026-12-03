-- 0099: invites are bound to the invited email and expire (card #222).
--
-- accept_workspace_invite (0004, latest definition 0097) accepted for
-- whoever held the token: any signed-in account could join, an invite
-- never went stale, and the domain allowlist was checked only when the
-- invite was created. Three rules move into the function, all raised
-- through orb_raise (0097):
--
--   1. Binding — only the invited address may accept. The claim's email
--      and the invite's email compare case-insensitively (both invite
--      writers lowercase the address; the claim may carry any case).
--   2. Expiry — workspace_invites.expires_at (added here) is seven days
--      from the invite. Refusal past it is PRECONDITION, the message a
--      catalogue consumer reads; the row stays pending so a resend
--      works. No new status value: expiry is a fact about a pending
--      invite, not a fourth state.
--   3. Allowlist — workspaces.invite_domains is re-checked at accept
--      time, the same predicate mcp_invite_member applies on create.
--
-- Guard order is identity → state → policy: a token holder learns the
-- invite is not for them before anything about its window or the
-- workspace's policy. Resend is the existing re-invite, not a new op:
-- both writers upsert on (workspace_id, email), which resets the status
-- — and now the window. The link itself is unchanged. The web Reinvite
-- button and MCP invite_member are the resend.
--
-- Invite rows are written by workspace owners and admins only.
-- Acceptance goes through accept_workspace_invite (security definer),
-- so the addressee needs no write access to the row.

-- ── the expiry column ────────────────────────────────────────────────
-- Every invite gets a window: fresh inserts from any writer (the
-- column default), and the rows that already exist. ADD COLUMN
-- evaluates a volatile default once at ALTER time, so existing rows
-- already read "seven days from this migration" — the restatement below
-- is the documented backfill for the pending rows (consumed rows can
-- never be accepted again, so only pending ones carry a live window).
alter table public.workspace_invites
  add column expires_at timestamptz not null default now() + interval '7 days';

update public.workspace_invites
   set expires_at = now() + interval '7 days'
 where status = 'pending';

-- ── accept_workspace_invite: latest definition 0097_error_catalogue.sql ──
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
  v_expires   timestamptz;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'not signed in');
  end if;

  select workspace_id, role, email, expires_at
    into v_workspace, v_role, v_email, v_expires
  from public.workspace_invites
  where token = p_token
    and status = 'pending';

  if v_workspace is null then
    perform public.orb_raise('NOT_FOUND', 'invite not found, revoked, or already used', jsonb_build_object('entity', 'invite'));
  end if;

  -- The binding: the invite names its recipient, and acceptance is
  -- that address's alone. The DETAIL carries only a masked hint of the
  -- invited address — masked here, because the caller of this function
  -- may be anyone holding the link.
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> lower(v_email) then
    perform public.orb_raise('FORBIDDEN', 'this invite was sent to a different email address',
      jsonb_build_object('entity', 'invite', 'email_hint',
        left(v_email, 1) || '***@' || split_part(v_email, '@', 2)));
  end if;

  if v_expires < now() then
    perform public.orb_raise('PRECONDITION', 'this invite has expired',
      jsonb_build_object('entity', 'invite', 'expires_at', v_expires));
  end if;

  -- The allowlist re-check: the invite predates this look, the
  -- workspace may have narrowed since. Same predicate as create-time
  -- (mcp_invite_member) so the two edges cannot drift apart.
  if exists (
    select 1 from public.workspaces w
    where w.id = v_workspace and coalesce(array_length(w.invite_domains, 1), 0) > 0
  ) and not exists (
    select 1 from public.workspaces w
    where w.id = v_workspace
      and lower(split_part(v_email, '@', 2)) = any (w.invite_domains)
  ) then
    perform public.orb_raise('FORBIDDEN', 'email domain is not in this workspace''s invite allowlist', jsonb_build_object('entity', 'workspace'));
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

-- 0094's grant set, restated: create-or-replace keeps the ACL, but the
-- security-definer surface stays explicit.
revoke execute on function public.accept_workspace_invite(text) from public, anon;
grant execute on function public.accept_workspace_invite(text) to authenticated, service_role;

-- ── invite rows: owner/admin writes only ─────────────────────────────
drop policy ws_invites_update_accept on public.workspace_invites;
create policy ws_invites_update_admin on public.workspace_invites
  for update
  using (public.user_workspace_role(workspace_id) in ('owner', 'admin'))
  with check (public.user_workspace_role(workspace_id) in ('owner', 'admin'));

-- ── mcp_invite_member: latest definition 0097_error_catalogue.sql ───
-- Only the write changes: the insert stamps the window, and the
-- conflict arm re-arms it — a re-invite of the same address is the
-- resend, so an expired invite comes back to pending with a fresh
-- seven days; the token is unchanged.
create or replace function public.mcp_invite_member(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path = 'public'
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
  insert into public.workspace_invites (workspace_id, email, role, status, invited_by, expires_at)
  values (v_ws, lower(coalesce(p_arg->>'email', '')),
          case when p_arg->>'role' = 'admin' then 'admin' else 'member' end,
          'pending', p_user_id, now() + interval '7 days')
  on conflict (workspace_id, email) do update
    set status = 'pending', role = excluded.role, invited_by = excluded.invited_by,
        expires_at = excluded.expires_at
  returning token into v_token;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('invite_path', '/invite/' || v_token));

-- ── teams ────────────────────────────────────────────────────────────
end;
$$;

-- ── mcp_list_pending_invites: latest definition 0097_error_catalogue.sql ──
-- Only the payload changes: each item carries its window and a derived
-- expired flag, so a connection can see which invites need a resend
-- without comparing timestamps itself.
create or replace function public.mcp_list_pending_invites(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path = 'public'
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
          'created_at', p.created_at,
          'expires_at', p.expires_at,
          'expired', p.expires_at < now()
        )
        order by p.created_at desc, p.id desc
      )
      from (
        select i.id, i.email, i.role, i.status, i.invited_by, i.created_at, i.expires_at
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
