-- 22: the workspace settings and member write path (card #132 second
-- half, ADR-5 part 4).
--
-- Like suite 21, this pins the contract with TIN rows written the way
-- the web app writes (PostgREST: role authenticated under the caller's
-- JWT; the server fn passes its own user id and mcp_caller_ok pins the
-- two together). These ops have no MCP tool yet, so there is no
-- mcp_exec twin to call — the second writer is the web path itself,
-- which is what keeps the behaviour honest until a tool maps on.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(74);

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

-- ── fixtures (supabase/seed.sql) ─────────────────────────────────────────
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner)
-- admin:    5eed0000-0000-4000-8000-000000000002 (ws A admin, Platform member)
-- member:   5eed0000-0000-4000-8000-000000000003 (Mia: ws A member + ws B
--           member, Platform team ADMIN; overrides Roadmap/Private/Announcements)
-- viewer:   5eed0000-0000-4000-8000-000000000004 (Vic: ws A member; Roadmap +
--           Announcements 'view' overrides)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (no workspace at all)
-- beta:     5eed0000-0000-4000-8000-000000000006 (ws B owner, sole)
-- ws A:     5eed0000-0000-4000-8001-00000000000a (Seed Alpha)
-- ws B:     5eed0000-0000-4000-8001-00000000000b (Seed Beta)
-- boards A: 8003-…-01 Roadmap · -02 Platform (team-granted) · -03 Private ·
--           -04 Announcements; ws B board: 8003-…-0b (Mia edit)
-- team:     5eed0000-0000-4000-8002-000000000001 (Platform, ws A)

-- ── update_workspace: rename / board_creation / invite_domains ────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', '  Seed Alpha Two  '))
             -> 'data' ->> 'name'), 'Seed Alpha Two',
           'web: renameWorkspace lands through the op (trimmed, 80 max)');
select is((select name from public.workspaces
            where id = '5eed0000-0000-4000-8001-00000000000a'::uuid), 'Seed Alpha Two',
           'web: the rename persisted');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000002'::uuid, 'mcp_update_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'Nope'))$$,
  'ORB_FORBIDDEN',
  'web: an admin cannot rename (the owner-only app rule)');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', '   '))$$,
  'ORB_VALIDATION',
  'web: a whitespace-only name is refused');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'board_creation', 'everyone'))
             -> 'data' ->> 'board_creation'), 'everyone',
           'web: updateBoardCreation lands through the op');
select is((select board_creation from public.workspaces
            where id = '5eed0000-0000-4000-8001-00000000000a'::uuid), 'everyone',
           'web: the policy persisted');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000002'::uuid, 'mcp_update_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'board_creation', 'everyone'))$$,
  'ORB_FORBIDDEN',
  'web: an admin cannot move the create-board gate');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'board_creation', 'nobody'))$$,
  'ORB_VALIDATION',
  'web: an unknown policy value is refused (not the raw check constraint)');
-- The web writer's cleaning: trim, lowercase, strip ONE leading '@',
-- drop malformed entries, keep first occurrences.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'invite_domains',
                                  '["Example.COM ", " @foo.co ", "bad domain", "x", "foo.co"]'::jsonb))
             -> 'data' -> 'invite_domains'), '["example.com", "foo.co"]'::jsonb,
           'web: updateInviteDomains cleans like the app writer');
select is((select invite_domains from public.workspaces
            where id = '5eed0000-0000-4000-8001-00000000000a'::uuid), '{example.com,foo.co}',
           'web: the allowlist persisted');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'invite_domains',
                                  (select jsonb_agg('d' || n || '.com') from generate_series(1, 60) as n)))
             ->> 'ok'), 'true',
           'web: sixty domains are accepted (the cap applies after cleaning)');
select is((select cardinality(invite_domains) from public.workspaces
            where id = '5eed0000-0000-4000-8001-00000000000a'::uuid), 50,
           'web: the allowlist keeps its first fifty (the app cap)');
-- Restore the settings the other suites read.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'board_creation', 'team_admins',
                                  'invite_domains', '[]'::jsonb))
             ->> 'ok'), 'true',
           'web: the settings restore through the same op');

-- ── delete_workspace: the 0069 preconditions, then the delete ────────────
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid))$$,
  'ORB_PRECONDITION',
  'web: a workspace with other members refuses (0069, said up front)');
create temp table doomed on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_create_workspace',
                      jsonb_build_object('name', 'Doomed'))
         ) -> 'data' ->> 'workspace_id')::uuid as id;
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_workspace',
               jsonb_build_object('workspace_id', (select id from doomed)))$$,
  'ORB_NOT_FOUND',
  'web: a non-member cannot even see the workspace (RLS)');
create temp table del_result on commit drop as
  select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_delete_workspace',
                    jsonb_build_object('workspace_id', (select id from doomed))) as r;
select is((select r ->> 'ok' from del_result), 'true',
           'web: the founding owner deletes the empty workspace');
select is((select count(*)::int from public.workspaces
            where id = (select id from doomed)), 0,
           'web: the workspace row is gone');
select is((select r -> 'recap_users' ->> 0 from del_result), '5eed0000-0000-4000-8000-000000000005',
           'web: the members ride the result for the token recap (row count 1: the creator alone)');
-- Cards anywhere in the workspace refuse the delete (the capsule).
create temp table carded on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_create_workspace',
                      jsonb_build_object('name', 'Carded'))
         ) -> 'data' ->> 'workspace_id')::uuid as id;
create temp table carded_board on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_create_board',
                      jsonb_build_object('name', 'Holding', 'workspace_id', (select id from carded)))
         ) -> 'data' ->> 'board_id')::uuid as id;
create temp table carded_list on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_create_list',
                      jsonb_build_object('board_id', (select id from carded_board), 'name', 'Inbox'))
         ) -> 'data' ->> 'list_id')::uuid as id;
create temp table carded_card on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_create_card',
                      jsonb_build_object('board_id', (select id from carded_board),
                                          'list_id', (select id from carded_list),
                                          'title', 'One card'))
         ) -> 'data' ->> 'card_id')::uuid as id;
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_delete_workspace',
               jsonb_build_object('workspace_id', (select id from carded)))$$,
  'ORB_PRECONDITION',
  'web: boards holding cards refuse the delete (the capsule, said up front)');
-- Cards are resolved, never deleted (0059) — the row leaves only
-- through a deliberate purge. The fixture removes it directly, the
-- way a purge would, so the precondition below can prove it clears.
delete from public.cards where id = (select id from carded_card);
select is((select count(*)::int from public.cards
            where id = (select id from carded_card)), 0,
           'fixture: the card row is gone (the purge path)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_delete_workspace',
               jsonb_build_object('workspace_id', (select id from carded)))
             ->> 'ok'), 'true',
           'web: the cardless workspace deletes');

-- ── revoke_invite: RLS is the rule; the op makes 0 rows honest ───────────
insert into public.workspace_invites (workspace_id, email, role, invited_by)
values ('5eed0000-0000-4000-8001-00000000000a'::uuid, 'revoke-me@example.test', 'member',
        '5eed0000-0000-4000-8000-000000000001'::uuid);
create temp table invite on commit drop as
  select id from public.workspace_invites
  where workspace_id = '5eed0000-0000-4000-8001-00000000000a'::uuid
    and email = 'revoke-me@example.test';
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_revoke_invite',
               jsonb_build_object('invite_id', (select id from invite)))$$,
  'ORB_NOT_FOUND',
  'web: a plain member cannot see the invite (RLS hides it)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000002'::uuid, 'mcp_revoke_invite',
               jsonb_build_object('invite_id', (select id from invite)))
             ->> 'ok'), 'true',
           'web: an admin revokes the invite through the op');
select is((select count(*)::int from public.workspace_invites
            where id = (select id from invite)), 0,
           'web: the invite row is gone');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_revoke_invite',
               jsonb_build_object('invite_id', gen_random_uuid()::text))$$,
  'ORB_NOT_FOUND',
  'web: revoking a missing invite is an honest NOT_FOUND (was a silent success)');

-- ── set_board_access: grant/clear and the first-access rule ──────────────
-- Vic has NO way into Private (…-03): a grant is his first access.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'access', 'edit'))
             -> 'data' ->> 'access'), 'edit',
           'web: setBoardAccess grants through the op');
select is((select count(*)::int from pg_temp.notices n
            where n.kind = 'access_granted'
              and n.board_id = '5eed0000-0000-4000-8003-000000000003'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 1,
           'web: the first grant notified (the only-way-in rule)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'access', 'view'))
             -> 'notifications'), '[]'::jsonb,
           'web: a re-grant notifies nobody (they could already see it)');
select is((select access from public.board_person_grants
            where board_id = '5eed0000-0000-4000-8003-000000000003'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 'view',
           'web: the re-grant updated the row');
-- The grant rule checks overrides only (the old writer's rule): a
-- team-covered member still gets the note on their first OVERRIDE.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000002'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                  'access', 'edit'))
             -> 'notifications' -> 0 ->> 'kind'), 'access_granted',
           'web: a team-covered member still hears about their first override (the app rule)');
-- …but the CLEAR is quiet when a team grant still covers them.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000002'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                  'access', null))
             -> 'notifications'), '[]'::jsonb,
           'web: a clear under team coverage notifies nobody (not locked out)');
select is((select count(*)::int from public.board_person_grants
            where board_id = '5eed0000-0000-4000-8003-000000000002'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 0,
           'web: the covered override cleared');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'access', null))
             -> 'notifications' -> 0 ->> 'kind'), 'access_revoked',
           'web: the clear that locks Vic out carries the notification');
select is((select count(*)::int from pg_temp.notices n
            where n.kind = 'access_revoked'
              and n.board_id = '5eed0000-0000-4000-8003-000000000003'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 1,
           'web: the access_revoked notification landed in the same transaction');
select is((select count(*)::int from public.board_person_grants
            where board_id = '5eed0000-0000-4000-8003-000000000003'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 0,
           'web: the override row is gone');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000004'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'access', 'edit'))$$,
  'ORB_FORBIDDEN',
  'web: a view-only member is refused by the op (0111 states the delegation right itself; Announcements — a board he can see)');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'access', 'rw'))$$,
  'ORB_VALIDATION',
  'web: an unknown access level is refused (not the raw check constraint)');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
               jsonb_build_object('board_id', gen_random_uuid()::text,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'access', 'edit'))$$,
  'ORB_NOT_FOUND',
  'web: an unknown board is NOT_FOUND');

-- ── update_member_role: the owner tier, the handover, the strip ───────────
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000002'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000002'::uuid,
                                  'role', 'member'))$$,
  'ORB_VALIDATION',
  'web: nobody changes their own role here');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                  'role', 'admin'))$$,
  'ORB_FORBIDDEN',
  'web: a plain member cannot change roles');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000005'::uuid,
                                  'role', 'member'))$$,
  'ORB_NOT_FOUND',
  'web: role changes name members only');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000002'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'owner'))$$,
  'ORB_FORBIDDEN',
  'web: only an owner grants the owner tier');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                  'role', 'admin'))
             -> 'data' ->> 'role'), 'admin',
           'web: the promotion lands through the op');
select is((select count(*)::int from pg_temp.notices n
            where n.kind = 'role_changed'
              and n.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and n.body = 'an admin'), 1,
           'web: the role_changed notification landed in the same transaction');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                  'role', 'admin'))
             -> 'notifications' -> 0 ->> 'kind'), 'role_changed',
           'web: the op result carries the row for the push fan-out');
select is((select count(*)::int from public.board_person_grants ba
            join public.boards b on b.id = ba.board_id
            where b.workspace_id = '5eed0000-0000-4000-8001-00000000000a'::uuid
              and ba.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 0,
           'web: the promotion stripped her overrides (the role speaks for itself)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                  'role', 'member'))
             -> 'data' ->> 'role'), 'member',
           'web: the demotion lands (another owner never needed — she was not one)');
select is((select role from public.workspace_members
            where workspace_id = '5eed0000-0000-4000-8001-00000000000a'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 'member',
           'web: the demotion persisted');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'owner'))
             -> 'data' ->> 'role'), 'owner',
           'web: an owner promotes a co-owner through the op');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'member'))
             -> 'data' ->> 'role'), 'member',
           'web: the co-owner demotes cleanly (another owner remains)');
-- Any owner may demote another, the founder included.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                  'role', 'owner'))
             -> 'data' ->> 'role'), 'owner',
           'web: Mia joins the owner tier');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000001'::uuid,
                                  'role', 'member'))
             -> 'data' ->> 'role'), 'member',
           'web: another owner may demote the founding owner');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                  'role', 'member'))$$,
  'ORB_VALIDATION',
  'web: the last-owner trap is a self-change the op already refuses');
-- Fixture fix-up (the test session has no JWT: the 0105 guards let
-- maintenance writes through, as they do for the seed). The handover
-- tests above leave Mia an owner and the founder a member — restore
-- the seed's seat map before the sections that need the founder in
-- charge.
select public.set_workspace_role('5eed0000-0000-4000-8001-00000000000a'::uuid, '5eed0000-0000-4000-8000-000000000001'::uuid, 'owner');
select public.set_workspace_role('5eed0000-0000-4000-8001-00000000000a'::uuid, '5eed0000-0000-4000-8000-000000000003'::uuid, 'member');

-- ── leave_workspace: self-service, the only-owner trap, the handover ─────
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_leave_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid))$$,
  'ORB_NOT_FOUND',
  'web: leaving a workspace you are not in is NOT_FOUND');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000006'::uuid, 'mcp_leave_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000b'::uuid))$$,
  'ORB_PRECONDITION',
  'web: the last owner cannot leave (transfer or delete instead)');
-- Leaving takes the person's overrides and team seats with it.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_leave_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000b'::uuid))
             ->> 'ok'), 'true',
           'web: Mia leaves workspace B through the op');
select is((select count(*)::int from public.workspace_members
            where workspace_id = '5eed0000-0000-4000-8001-00000000000b'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 0,
           'web: her B membership is gone');
select is((select count(*)::int from public.board_person_grants
            where board_id = '5eed0000-0000-4000-8003-00000000000b'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 0,
           'web: her override went with the membership');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000002'::uuid, 'mcp_leave_workspace',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid))
             ->> 'ok'), 'true',
           'web: the ws A admin leaves through the op');
select is((select count(*)::int from public.team_members
            where team_id = '5eed0000-0000-4000-8002-000000000001'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000002'::uuid), 0,
           'web: the leaving member''s team seat went with the membership');
-- An owner may leave once a second owner exists.
create temp table handoff on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_create_workspace',
                      jsonb_build_object('name', 'Handoff'))
         ) -> 'data' ->> 'workspace_id')::uuid as id;
select public.join_workspace((select id from handoff), '5eed0000-0000-4000-8000-000000000003'::uuid, 'member');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', (select id from handoff),
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                  'role', 'owner'))
             -> 'data' ->> 'role'), 'owner',
           'web: the founder promotes a co-owner (fixture for the handover)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_leave_workspace',
               jsonb_build_object('workspace_id', (select id from handoff)))
             ->> 'ok'), 'true',
           'web: the owner leaves through the op');
select is((select role from public.workspace_members where workspace_id = (select id from handoff)
            and user_id = '5eed0000-0000-4000-8000-000000000003'), 'owner',
           'web: the remaining owner keeps the workspace');
select is((select count(*)::int from public.workspace_members
            where workspace_id = (select id from handoff)), 1,
           'web: only the remaining owner is a member');

-- ── remove_member: admins only, owners demoted first, the strip ──────────
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_remove_member',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000001'::uuid))$$,
  'ORB_VALIDATION',
  'web: self-exit is the leave op, not remove');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_remove_member',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid))$$,
  'ORB_FORBIDDEN',
  'web: a plain member cannot remove anyone');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_remove_member',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))$$,
  'ORB_FORBIDDEN',
  'web: a non-member cannot remove anyone');
-- An owner must be demoted first (no non-owner boots an owner out).
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'owner'))
             -> 'data' ->> 'role'), 'owner',
           'web: Vic joins the owner tier (fixture for the demote-first rule)');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_remove_member',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))$$,
  'ORB_PRECONDITION',
  'web: an owner must be demoted first');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                  'role', 'member'))
             -> 'data' ->> 'role'), 'member',
           'web: the demotion clears the removal (fixture)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_remove_member',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid))
             ->> 'ok'), 'true',
           'web: removeMember lands through the op');
select is((select count(*)::int from public.workspace_members
            where workspace_id = '5eed0000-0000-4000-8001-00000000000a'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 0,
           'web: the membership is gone');
select is((select count(*)::int from public.team_members
            where team_id = '5eed0000-0000-4000-8002-000000000001'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 0,
           'web: the removed member left with their team seats stripped');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_remove_member',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'user_id', '5eed0000-0000-4000-8000-000000000005'::uuid))$$,
  'ORB_NOT_FOUND',
  'web: removing a non-member is NOT_FOUND');

select * from finish();
rollback;
