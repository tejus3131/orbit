-- 25: notification write scope (cards #247, #223).
--
-- The write contract, from both ends:
--   * refusals — a direct INSERT is refused by the privilege system
--     itself, whatever row it names (authenticated and anon hold no
--     INSERT, and the resolver is not callable outside the writers);
--   * every legitimate writer still lands its rows: mentions, chat,
--     assignments, team membership, roles, board access grants and
--     revokes, access requests and resolves, and the invite note.
-- The op calls go through the web helper (PostgREST: role
-- authenticated under the caller's JWT). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(60);

-- A notification with the event it points at, named as the assertions
-- below read it.
create temp view notices with (security_invoker = true) as
select n.id, n.account_id as user_id, n.seen_at, n.created_at, n.event_id,
       e.kind, e.board_id, e.card_id, e.agent,
       e.detail->>'body' as body, e.detail->>'href' as href,
       a.account_id as actor_id,
       case when s.kind = 'person' then s.account_id end as subject_id,
       case when s.kind <> 'person' then s.id end as subject_team_id
  from public.notifications n
  join public.events e on e.id = n.event_id
  left join public.teams a on a.id = e.actor_id
  left join public.teams s on s.id = e.subject;
grant select on notices to authenticated, service_role, anon;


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
-- ws A:     5eed0000-0000-4000-8001-00000000000a (Seed Alpha)
-- team:     5eed0000-0000-4000-8002-000000000001 (Platform, ws A)
-- boards A: 8003-…-01 Roadmap · -02 Platform (team-granted) · -03 Private ·
--           -04 Announcements
-- card:     5eed0000-0000-4000-8005-000000001001 (Roadmap #001, unassigned)

-- ── direct inserts: refused by the privilege system itself ────────────────
select throws_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003'::uuid,
    $i$insert into public.notifications (account_id, event_id)
      values ('5eed0000-0000-4000-8000-000000000003', 1)$i$)$q$,
  '42501', null,
  'direct insert: refused, whatever actor the row names');
select throws_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003'::uuid,
    $i$insert into public.notifications (account_id, event_id)
      values ('5eed0000-0000-4000-8000-000000000004', 1)$i$)$q$,
  '42501', null,
  'direct insert: refused, whatever recipient the row names');
select throws_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003'::uuid,
    $i$insert into public.notifications (account_id, event_id)
      values ('5eed0000-0000-4000-8000-000000000005', 1)$i$)$q$,
  '42501', null,
  'direct insert: refused, even for a recipient inside the board');
select throws_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000005'::uuid,
    $i$insert into public.notifications (account_id, event_id)
      values ('5eed0000-0000-4000-8000-000000000005', 1)$i$)$q$,
  '42501', null,
  'direct insert: refused, even for a caller who can see the board');
select throws_ok(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003'::uuid,
    $i$insert into public.notifications (account_id, event_id)
      values ('5eed0000-0000-4000-8000-000000000003', 1)$i$)$q$,
  '42501', null,
  'direct insert: refused, even for the writer themself');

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

-- ── mentions and chat (the ops' own definer writers) ──────────────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
               jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                  'body', 'ping [mia](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ') please'))
             -> 'notifications' -> 0 ->> 'user_id'), '5eed0000-0000-4000-8000-000000000003',
           'mention: the comment mention reaches its target');
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'mention'
              and board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
              and card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and actor_id = '5eed0000-0000-4000-8000-000000000001'::uuid), 1,
           'mention: the loud row landed');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_post_board_message',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'body', 'hello [mia](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ')'))$$,
  'ORB_NOT_FOUND',
  'board chat: a caller without the board is refused before anything resolves');
select is((select count(*)::int from pg_temp.notices
            where kind = 'mention'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid), 0,
           'board chat: nothing landed for the board they cannot see');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
               jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                  'description', 'see [mia](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ')'))
             -> 'notifications' -> 0 ->> 'kind'), 'mention',
           'description mention: the description writer delivers its target');
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'mention'
              and card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and actor_id = '5eed0000-0000-4000-8000-000000000001'::uuid
              and body = 'see [mia](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ')'), 1,
           'description mention: the loud row landed');
select is((select count(*)::int from public.events e
            where e.kind = 'mention'
              and e.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and e.detail->>'href' like '/b/%?card=5eed0000-0000-4000-8005-000000001001'), 1,
           'description mention: it names the card itself, not its comments');
select throws_like(
  $q$select pg_temp.as_user('5eed0000-0000-4000-8000-000000000004'::uuid,
    $i$select public.notify_card_description_mentions(
             '5eed0000-0000-4000-8005-000000001001'::uuid)$i$)$q$,
  'ORB_NOT_FOUND',
  'description mention: a caller who cannot edit the card''s board is refused');

-- ── assignments (the definer writer, best-effort branch) ──────────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
               jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                  'assignees', jsonb_build_array(public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003'))))
             -> 'notifications' -> 0 ->> 'kind'), 'assignment',
           'assignment: the newly assigned person is reported');
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'assignment'
              and card_id = '5eed0000-0000-4000-8005-000000001001'::uuid), 1,
           'assignment: the row landed');

-- ── the self-serve request and its resolution (SECURITY DEFINER) ─────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'self_request_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid))
             -> 'data' ->> 'requested'), 'true',
           'request: the self-serve ask is accepted');
select is((select count(*)::int from pg_temp.notices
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
select is((select count(*)::int from pg_temp.notices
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
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'access_granted'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid), 1,
           'resolve: the granted subject got their row');
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'access_provided'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid), 1,
           'resolve: the asker got their provided row');

-- ── the grant op (the grant's own definer writer) ──────────────────────────
-- Vic has no way into Platform (…-02): the team grant covers only
-- Mia and the ws admin, and he is not on the team.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_grant_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000002'::uuid,
                                  'user_ids', '["5eed0000-0000-4000-8000-000000000004"]'::jsonb))
             -> 'data' ->> 'granted_users'), '1',
           'grant: the access grant landed');
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'access_granted'
              and board_id = '5eed0000-0000-4000-8003-000000000002'::uuid), 1,
           'grant: the granted person got their row');

-- ── board access clear (SECURITY DEFINER: the recipient just lost access) ─
insert into public.board_access (board_id, team_id, access)
values ('5eed0000-0000-4000-8003-000000000003',
        public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004'),
        'view')
on conflict (board_id, team_id) do nothing;
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'access', null))
             -> 'notifications' -> 0 ->> 'kind'), 'access_revoked',
           'revoke: the lockout is reported');
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'access_revoked'
              and board_id = '5eed0000-0000-4000-8003-000000000003'::uuid), 1,
           'revoke: the person who just lost the board got their row');

-- ── team membership (SECURITY DEFINER: board-less rows to someone else) ──
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_team_member',
               jsonb_build_object('team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))
             -> 'notifications' -> 0 ->> 'kind'), 'team_added',
           'team: the added member is reported');
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'team_added'
              and subject_team_id = '5eed0000-0000-4000-8002-000000000001'::uuid), 1,
           'team: the added member got their board-less row');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_remove_team_member',
               jsonb_build_object('team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))
             -> 'notifications' -> 0 ->> 'kind'), 'team_removed',
           'team: the removed member is reported');
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'team_removed'
              and subject_team_id = '5eed0000-0000-4000-8002-000000000001'::uuid), 1,
           'team: the removed member got their board-less row');

-- ── the team grant clear (SECURITY DEFINER: recipients after losing access) ─
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_team_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000002'::uuid,
                                  'team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                  'access', null))
             ->> 'ok'), 'true',
           'team grant: the clear is accepted');
select is((select count(*)::int from pg_temp.notices
            where kind = 'access_revoked'
              and board_id = '5eed0000-0000-4000-8003-000000000002'::uuid), 1,
           'team grant: only the blocked member (not the ws admin) was notified');
select is((select count(*)::int from pg_temp.notices
            where kind = 'access_revoked'
              and board_id = '5eed0000-0000-4000-8003-000000000002'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 1,
           'team grant: the blocked member is Mia');

-- ── role changes (SECURITY DEFINER: board-less rows to someone else) ──────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'admin'))
             -> 'notifications' -> 0 ->> 'kind'), 'role_changed',
           'role: the promotion is reported');
select is((select count(*)::int from pg_temp.notices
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
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and kind = 'invite'
              and actor_id = '5eed0000-0000-4000-8000-000000000001'::uuid), 1,
           'invite note: the invited account got the row');
select is((select n.href from pg_temp.notices n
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
select is((select count(*)::int from pg_temp.notices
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
                              public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000002'),
                              -- an outsider has no person team here
                              '5eed0000-0000-4000-8000-000000000005')));
select is((select count(*)::int from pg_temp.notices
            where kind = 'assignment'
              and user_id = '5eed0000-0000-4000-8000-000000000002'::uuid
              and card_id = '5eed0000-0000-4000-8005-000000001001'::uuid), 1,
           'assignment: an assignee who cannot see the board does not cost the others their note');

-- ── the write contract itself: only database functions write ─────────────
select ok(not has_table_privilege('authenticated', 'public.notifications', 'insert'),
           'authenticated holds no INSERT on notifications');
select ok(not has_table_privilege('anon', 'public.notifications', 'insert'),
           'anon holds no INSERT on notifications');
select ok(not has_function_privilege('authenticated',
           'public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[], uuid, text)', 'execute'),
           'the resolver is not callable outside the definer writers');
select ok(not has_function_privilege('anon', 'public.notify_comment_mentions(uuid)', 'execute'),
           'anon cannot execute the comment writer');
select is(array(select f from unnest(array[
            'public.notify_comment_mentions(uuid)',
            'public.notify_board_message_mentions(uuid)',
            'public.notify_card_description_mentions(uuid)',
            'public.notify_new_assignees(uuid, uuid[])',
            'public.notify_access_requests(uuid, uuid[], uuid[], uuid, text)',
            'public.notify_access_grants(uuid, uuid[], uuid[], uuid, text)'
          ]::text[]) f
          where not has_function_privilege('authenticated', f, 'execute')),
          '{}'::text[],
          'the definer writers are executable by the web app');

select * from finish();
rollback;
