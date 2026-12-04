-- 25: notification write scope (card #247).
--
-- The insert contract from 0111, from both ends:
--   * refusals — a row naming another actor, a board-less row to
--     someone else, a board row whose recipient cannot see the board,
--     and a caller with no access to the board at all;
--   * every legitimate writer still lands its rows: mentions, chat,
--     assignments, team membership, roles, board access grants and
--     revokes, access requests and resolves, and the invite note.
-- The op calls go through the web helper (PostgREST: role
-- authenticated under the caller's JWT). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(53);

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write: PostgREST runs role authenticated under the
-- caller's JWT; the server fn passes its own user id, and the op pins
-- the two together (mcp_caller_ok).
create function pg_temp.web(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute format('select public.%I(%L, %L)', p_op, p_user, p_arg::text) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- A direct statement as a seeded user (the PostgREST shape minus the
-- function hop: role authenticated under the caller's JWT).
create function pg_temp.as_user(p_user uuid, p_sql text) returns void
language plpgsql as $$
declare
  v_role text := (select role_name from base);
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
end $$;

-- The chat-mention helper's own shape: (actor, board, card, body, followers).
create function pg_temp.web_chat(p_user uuid, p_board uuid, p_card uuid, p_body text)
returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute format('select public.notify_chat_mentions(%L, %L, %L, %L, %L)',
                   p_user, p_board, p_card, p_body, '{}') into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- The invite note's own shape: (workspace, email), still role
-- authenticated under the caller's JWT.
create function pg_temp.web_invite(p_user uuid, p_ws uuid, p_email text) returns void
language plpgsql as $$
declare
  v_role text := (select role_name from base);
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    perform public.notify_workspace_invite(p_ws, p_email);
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
end $$;

-- ── fixtures (supabase/seed.sql) ─────────────────────────────────────────
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner)
-- admin:    5eed0000-0000-4000-8000-000000000002 (ws A admin, Platform member)
-- member:   5eed0000-0000-4000-8000-000000000003 (Mia: ws A member, Platform
--           team admin; Roadmap/Private edit, Announcements view)
-- viewer:   5eed0000-0000-4000-8000-000000000004 (Vic: ws A member; Roadmap +
--           Announcements view)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (no workspace at all)
-- ws A:     5eed0000-0000-4000-8001-0000000000a (Seed Alpha)
-- team:     5eed0000-0000-4000-8002-000000000001 (Platform, ws A)
-- boards A: 8003-…-01 Roadmap · -02 Platform (team-granted) · -03 Private ·
--           -04 Announcements
-- card:     5eed0000-0000-4000-8005-000000001001 (Roadmap #001, unassigned)

-- ── the insert policy: refusals ──────────────────────────────────────────
select throws_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003'::uuid,
    $i$insert into public.notifications (user_id, kind, board_id, actor_id, body)
       values ('5eed0000-0000-4000-8000-000000000003', 'mention',
               '5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8000-000000000002',
               'not my words')$i$)$q$,
  '42501', null,
  'policy: a row naming another actor is refused');
select throws_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003'::uuid,
    $i$insert into public.notifications (user_id, kind, actor_id, body)
       values ('5eed0000-0000-4000-8000-000000000004', 'invite',
               '5eed0000-0000-4000-8000-000000000003', 'board-less, someone else')$i$)$q$,
  '42501', null,
  'policy: a board-less row addressed to someone else is refused');
select throws_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003'::uuid,
    $i$insert into public.notifications (user_id, kind, board_id, actor_id, body)
       values ('5eed0000-0000-4000-8000-000000000005', 'mention',
               '5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8000-000000000003',
               'recipient cannot see the board')$i$)$q$,
  '42501', null,
  'policy: a board row whose recipient cannot see the board is refused');
select throws_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000005'::uuid,
    $i$insert into public.notifications (user_id, kind, board_id, actor_id, body)
       values ('5eed0000-0000-4000-8000-000000000005', 'mention',
               '5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8000-000000000005',
               'caller cannot see the board')$i$)$q$,
  '42501', null,
  'policy: a caller with no access to the board is refused');
select lives_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003'::uuid,
    $i$insert into public.notifications (user_id, kind, actor_id, body)
       values ('5eed0000-0000-4000-8000-000000000003', 'mention',
               '5eed0000-0000-4000-8000-000000000003', 'my own note to myself')$i$)$q$,
  'policy: a board-less row addressed to the writer themself is allowed');

-- ── the ops' own caller checks (SECURITY DEFINER) ────────────────────────
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_add_team_member',
               jsonb_build_object('team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))$$,
  'ORB_FORBIDDEN',
  'op check: a plain member cannot add a team member');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'access', 'edit'))$$,
  'ORB_FORBIDDEN',
  'op check: a viewer cannot manage board access');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_set_board_team_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                  'team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'access', 'edit'))$$,
  'ORB_FORBIDDEN',
  'op check: a plain member cannot manage team access on a board');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'admin'))$$,
  'ORB_FORBIDDEN',
  'op check: a plain member cannot change roles');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_resolve_access_request',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'grant', 'true'))$$,
  'ORB_FORBIDDEN',
  'op check: a plain member cannot resolve access requests');
select throws_like(
  $$select pg_temp.web_invite('5eed0000-0000-4000-8000-000000000003'::uuid,
               '5eed0000-0000-4000-8001-00000000000a'::uuid, 'viewer@example.test')$$,
  'ORB_NOT_FOUND',
  'invite note: a plain member cannot send it');
select throws_like(
  $$select pg_temp.web_invite('5eed0000-0000-4000-8000-000000000005'::uuid,
               '5eed0000-0000-4000-8001-00000000000a'::uuid, 'member@example.test')$$,
  'ORB_NOT_FOUND',
  'invite note: an outsider cannot send it');

-- ── mentions and chat (the policy-gated writers) ──────────────────────────
select is((pg_temp.web_chat('5eed0000-0000-4000-8000-000000000001'::uuid,
               '5eed0000-0000-4000-8003-000000000001'::uuid,
               '5eed0000-0000-4000-8005-000000001001'::uuid,
               'ping [mia](user:5eed0000-0000-4000-8000-000000000003) please')
             -> 'loud' -> 0 ->> 'user_id'), '5eed0000-0000-4000-8000-000000000003',
           'mention: the board mention reaches its target');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'mention'
              and board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
              and card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and actor_id = '5eed0000-0000-4000-8000-000000000001'::uuid), 1,
           'mention: the loud row landed');
select is((pg_temp.web_chat('5eed0000-0000-4000-8000-000000000004'::uuid,
               '5eed0000-0000-4000-8003-000000000003'::uuid, null,
               'hello [mia](user:5eed0000-0000-4000-8000-000000000003)')
             ->> 'loud'), '[]',
           'mention: a caller without the board resolves nobody');
select is((select count(*)::int from public.notifications
            where kind = 'mention'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid), 0,
           'mention: nothing landed for the board they cannot see');
select throws_like(
  $$select pg_temp.web_chat('5eed0000-0000-4000-8000-000000000001'::uuid,
               '5eed0000-0000-4000-8003-000000000001'::uuid,
               '5eed0000-0000-4000-8005-000000004001'::uuid,
               'ping [mia](user:5eed0000-0000-4000-8000-000000000003)')$$,
  'ORB_NOT_FOUND',
  'mention: a card from another board is refused (the click target must belong to the row''s board)');
select throws_like(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid,
    $i$select public.notify_card_description_mentions(
             '5eed0000-0000-4000-8000-000000000001'::uuid,
             '5eed0000-0000-4000-8003-000000000001'::uuid,
             '5eed0000-0000-4000-8005-000000004001'::uuid,
             'see [mia](user:5eed0000-0000-4000-8000-000000000003)')$i$)$q$,
  'ORB_NOT_FOUND',
  'description mention: a card from another board is refused too');

-- ── assignments (the policy-gated writer, best-effort branch) ─────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
               jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                  'assignees', '["5eed0000-0000-4000-8000-000000000003"]'::jsonb))
             -> 'notifications' -> 0 ->> 'kind'), 'assignment',
           'assignment: the newly assigned person is reported');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'assignment'
              and card_id = '5eed0000-0000-4000-8005-000000001001'::uuid), 1,
           'assignment: the row landed');

-- ── the self-serve request and its resolution (SECURITY DEFINER) ─────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'self_request_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid))
             -> 'data' ->> 'requested'), 'true',
           'request: the self-serve ask is accepted');
select is((select count(*)::int from public.notifications
            where kind = 'access_request'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid
              and actor_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 2,
           'request: every workspace owner/admin was asked');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_resolve_access_request',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'grant', 'false'))
             -> 'data' ->> 'askers_notified'), '1',
           'resolve: the deny reached the asker');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'access_denied'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid), 1,
           'resolve: the denied asker (who cannot see the board) got their row');

-- ── the on-behalf request and its grant (both writers) ────────────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_request_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_ids', '["5eed0000-0000-4000-8000-000000000004"]'::jsonb))
             -> 'data' ->> 'asked'), '2',
           'request: the on-behalf ask reached both owners/admins');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_resolve_access_request',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'grant', 'true'))
             -> 'data' ->> 'granted'), 'true',
           'resolve: the grant is accepted');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'access_granted'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid), 1,
           'resolve: the granted subject got their row');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'access_provided'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid), 1,
           'resolve: the asker got their provided row');

-- ── the grant op (the policy-gated writer) ───────────────────────────────
-- Vic has no way into Platform (…-02): the team grant covers only
-- Mia and the ws admin, and he is not on the team.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_grant_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000002'::uuid,
                                  'user_ids', '["5eed0000-0000-4000-8000-000000000004"]'::jsonb))
             -> 'data' ->> 'granted_users'), '1',
           'grant: the access grant landed');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'access_granted'
              and board_id = '5eed0000-0000-4000-8003-000000000002'::uuid), 1,
           'grant: the granted person got their row');

-- ── board access clear (SECURITY DEFINER: the recipient just lost access) ─
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000005'::uuid,
                                  'access', null))
             -> 'notifications' -> 0 ->> 'kind'), 'access_revoked',
           'revoke: the lockout is reported');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000005'::uuid
              and kind = 'access_revoked'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid), 1,
           'revoke: the person who just lost the board got their row');

-- ── team membership (SECURITY DEFINER: board-less rows to someone else) ──
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_team_member',
               jsonb_build_object('team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))
             -> 'notifications' -> 0 ->> 'kind'), 'team_added',
           'team: the added member is reported');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'team_added'
              and subject_team_id = '5eed0000-0000-4000-8002-000000000001'::uuid), 1,
           'team: the added member got their board-less row');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_remove_team_member',
               jsonb_build_object('team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))
             -> 'notifications' -> 0 ->> 'kind'), 'team_removed',
           'team: the removed member is reported');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'team_removed'
              and subject_team_id = '5eed0000-0000-4000-8002-000000000001'::uuid), 1,
           'team: the removed member got their board-less row');

-- ── the team grant clear (SECURITY DEFINER: recipients after losing access)
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_team_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000002'::uuid,
                                  'team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'access', null))
             ->> 'ok'), 'true',
           'team grant: the clear is accepted');
select is((select count(*)::int from public.notifications
            where kind = 'access_revoked'
              and board_id = '5eed0000-0000-4000-8003-000000000002'::uuid), 1,
           'team grant: only the blocked member (not the ws admin) was notified');
select is((select count(*)::int from public.notifications
            where kind = 'access_revoked'
              and board_id = '5eed0000-0000-4000-8003-000000000002'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 1,
           'team grant: the blocked member is Mia');

-- ── role changes (SECURITY DEFINER: board-less rows to someone else) ─────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'admin'))
             -> 'notifications' -> 0 ->> 'kind'), 'role_changed',
           'role: the promotion is reported');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'role_changed'
              and actor_id = '5eed0000-0000-4000-8000-000000000001'::uuid), 1,
           'role: the member got their board-less row');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'member'))
             -> 'notifications' -> 0 ->> 'kind'), 'role_changed',
           'role: the demotion is reported too');

-- ── the invite note (SECURITY DEFINER, derived from the invite row) ─────
insert into public.workspace_invites (workspace_id, email, role, status, invited_by, expires_at)
values ('5eed0000-0000-4000-8001-00000000000a'::uuid, 'member@example.test', 'member',
        'pending', '5eed0000-0000-4000-8000-000000000001'::uuid,
        now() + interval '7 days');
select lives_ok(
  $$select pg_temp.web_invite('5eed0000-0000-4000-8000-000000000001'::uuid,
               '5eed0000-0000-4000-8001-00000000000a'::uuid, 'member@example.test')$$,
  'invite note: the owner call is quiet (void)');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'invite'
              and actor_id = '5eed0000-0000-4000-8000-000000000001'::uuid), 1,
           'invite note: the invited account got the row');
select is((select n.href from public.notifications n
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'invite'),
          (select '/invite/' || i.token from public.workspace_invites i
            where i.workspace_id = '5eed0000-0000-4000-8001-00000000000a'::uuid
              and i.email = 'member@example.test'),
           'invite note: the click target is the invite row''s own token path');
select lives_ok(
  $$select pg_temp.web_invite('5eed0000-0000-4000-8000-000000000001'::uuid,
               '5eed0000-0000-4000-8001-00000000000a'::uuid, 'viewer@example.test')$$,
  'invite note: an email with no live invite is quiet too');
select is((select count(*)::int from public.notifications
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'invite'), 0,
           'invite note: nothing was written without a live invite');

-- ── definer ops keep the rights row-level security gave ─────────────────
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_add_team_member',
               jsonb_build_object('team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))$$,
  'ORB_NOT_FOUND', 'visibility: a team outside your workspaces is not found');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000005'::uuid,
                                  'access', 'edit'))$$,
  'ORB_NOT_FOUND', 'visibility: a board you cannot see is not found');
insert into public.team_members (team_id, user_id, role)
values ('5eed0000-0000-4000-8002-000000000001', '5eed0000-0000-4000-8000-000000000004', 'admin')
on conflict (team_id, user_id) do update set role = excluded.role;
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_team_member',
               jsonb_build_object('team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'member'))$$,
  'ORB_FORBIDDEN', 'team: a team admin cannot change another team admin''s row');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_remove_team_member',
               jsonb_build_object('team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))$$,
  'ORB_NOT_FOUND', 'team: a team admin cannot remove another team admin');
select ok(not has_function_privilege('anon', 'public.user_board_access_for(uuid, uuid)', 'execute'),
          'anon cannot execute the recipient probe');
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
         jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                            'assignees', jsonb_build_array(
                              '5eed0000-0000-4000-8000-000000000002',
                              '5eed0000-0000-4000-8000-000000000005')));
select is((select count(*)::int from public.notifications
            where kind = 'assignment'
              and user_id = '5eed0000-0000-4000-8000-000000000002'::uuid
              and card_id = '5eed0000-0000-4000-8005-000000001001'::uuid), 1,
          'assignment: an assignee who cannot see the board does not cost the others their note');

select * from finish();
rollback;
