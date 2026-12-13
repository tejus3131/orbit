-- 21: the single workspace-surface write path (card #132, ADR-5 part 4).
--
-- The web server functions and the MCP ops now write through the same
-- per-op functions, so the two paths cannot drift. Like suites 15/17/18,
-- this pins the contract with TIN rows — one written the way the web app
-- writes (PostgREST: role authenticated under the caller's JWT), one
-- the way the edge function writes (mcp_exec under service_role) — and
-- proves the web-only p_arg keys (status minutes, update_me
-- allow_empty, rename_tag description) do exactly what the old TS
-- writers did, and nothing else. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(71);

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

-- The MCP write, the way the edge function makes it: service_role ->
-- mcp_exec (unrestricted scope), which impersonates the PAT user and
-- stamps agent provenance.
create function pg_temp.mcp(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('role', 'service_role', true);
  begin
    select public.mcp_exec(p_user, p_op, p_arg) into r;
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
-- member:   5eed0000-0000-4000-8000-000000000003 (ws A member, Platform admin)
-- viewer:   5eed0000-0000-4000-8000-000000000004 (ws A member)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (no workspace at all)
-- ws A:     5eed0000-0000-4000-8001-00000000000a (board_creation: team_admins)
-- team:     5eed0000-0000-4000-8002-000000000001 (Platform: member=admin, admin=member)
-- tags A:  5eed0000-0000-4000-8006-0000000000a1 (bug), …0a2 (feature), …0a3 (perf)

-- ── status: setStatus (web) vs set_status (MCP) ──────────────────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_status',
              jsonb_build_object('emoji', '🚀', 'label', 'shipping', 'dnd', true,
                                 'minutes', 30))
            -> 'data' ->> 'emoji'), '🚀',
          'web: setStatus lands through mcp_set_status');
select is((select status_emoji from public.teams
            where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000001'::uuid
            limit 1), '🚀',
          'web: the emoji row landed');
select is((select status_dnd from public.teams
            where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000001'::uuid
            limit 1), true,
          'web: dnd landed');
select ok((select bool_and(status_clear_at > now() and status_clear_at < now() + interval '31 minutes')
           from public.teams
           where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000001'::uuid),
          'web: minutes armed the self-clearing window');
select is((pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'set_status',
              jsonb_build_object('emoji', '☕', 'label', 'focus'))
            -> 'data' ->> 'emoji'), '☕',
          'mcp: set_status lands through mcp_exec');
select is((select bool_and(status_clear_at is null) from public.teams
            where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000002'::uuid), true,
          'mcp: no minutes key, no expiry');
-- The full-write rule (0121): every set_status settles the window, the
-- way the web's always-sent minutes key already did. An ABSENT key is a
-- "no limit" write — it clears any window, including an expired one.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_status',
              jsonb_build_object('emoji', '🚀', 'label', 'still shipping', 'dnd', true))
            -> 'data' ->> 'emoji'), '🚀',
          'web: a re-set without minutes is allowed');
select is((select bool_and(status_clear_at is null) from public.teams
            where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000001'::uuid), true,
          'web: the absent minutes key settled the window (no limit)');
-- minutes: null clears it too (the web's explicit "no limit" write).
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_status',
              jsonb_build_object('emoji', '🚀', 'label', 'shipping', 'dnd', true,
                                 'minutes', null))
            -> 'data' ->> 'emoji'), '🚀',
          'web: a null minutes write is allowed');
select is((select bool_and(status_clear_at is null) from public.teams
            where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000001'::uuid), true,
          'web: minutes null cleared the window');
-- The agent surface now arms the same window the web picker arms.
select is((pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'set_status',
              jsonb_build_object('emoji', '⏳', 'label', 'away', 'minutes', 30))
            -> 'data' ->> 'emoji'), '⏳',
          'mcp: set_status with minutes lands through mcp_exec');
select ok((select bool_and(status_clear_at > now() and status_clear_at < now() + interval '31 minutes')
            from public.teams
            where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000002'::uuid),
          'mcp: minutes armed the self-clearing window');
-- The #225 drift: an agent re-set after an EXPIRED window must revive
-- the status, not leave it reading as expired. A stale agent call
-- without minutes settles the window to "no limit".
select set_config('orbit.seating', 'on', true);
update public.teams
set status_clear_at = now() - interval '1 minute'
where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000002'::uuid;
select set_config('orbit.seating', '', true);
select is((pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'set_status',
              jsonb_build_object('emoji', '☕', 'label', 'back'))
            -> 'data' ->> 'emoji'), '☕',
          'mcp: a re-set over an expired window lands');
select is((select bool_and(status_clear_at is null) from public.teams
            where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000002'::uuid), true,
          'mcp: the re-set did not keep the expired window');
-- ... and a re-set that arms a fresh window replaces the expired one.
select is((pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'set_status',
              jsonb_build_object('emoji', '⏳', 'label', 'away again', 'minutes', 15))
            -> 'data' ->> 'emoji'), '⏳',
          'mcp: a timed re-set over an expired window lands');
select ok((select bool_and(status_clear_at > now()) from public.teams
            where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000002'::uuid),
          'mcp: the timed re-set armed a fresh window');

-- ── status presets: save / replace / cap / delete ─────────────────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_save_status_preset',
              jsonb_build_object('emoji', '🏝️', 'label', 'vacation', 'dnd', true))
            ->> 'ok'), 'true',
          'web: saveStatusPreset lands through the op');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_save_status_preset',
              jsonb_build_object('emoji', '🎧', 'label', 'focus', 'dnd', false))
            ->> 'ok'), 'true',
          'web: a second preset lands');
-- Saving the SAME (emoji, label) again replaces it — no duplicate.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_save_status_preset',
              jsonb_build_object('emoji', '🏝️', 'label', 'vacation', 'dnd', false))
            ->> 'ok'), 'true',
          'web: re-saving an existing preset is allowed');
select is((select jsonb_array_length(presets) from public.status_settings
            where account_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 2,
          'web: re-saving replaced, not appended');
select is((select presets @> '[{"emoji":"🏝️","label":"vacation","dnd":false}]'::jsonb
           from public.status_settings
           where account_id = '5eed0000-0000-4000-8000-000000000004'::uuid), true,
          'web: the replacement carried the new dnd');
-- The cap: nine distinct presets keep the first eight (the app's slice).
insert into public.status_settings (account_id, presets)
values ('5eed0000-0000-4000-8000-000000000005'::uuid,
        (select jsonb_agg(jsonb_build_object('emoji', 'e' || n, 'label', 'l' || n, 'dnd', false))
         from generate_series(1, 8) as n));
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_save_status_preset',
              jsonb_build_object('emoji', 'NEW', 'label', 'ninth', 'dnd', false))
            ->> 'ok'), 'true',
          'web: a ninth preset save is allowed');
select is((select jsonb_array_length(presets) from public.status_settings
            where account_id = '5eed0000-0000-4000-8000-000000000005'::uuid), 8,
          'web: the list keeps its first eight (the app cap)');
select is((select presets @> '[{"emoji":"e1","label":"l1","dnd":false}]'::jsonb
           from public.status_settings
           where account_id = '5eed0000-0000-4000-8000-000000000005'::uuid), true,
          'web: the oldest presets survived the cap');
-- Delete by zero-based index.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_delete_status_preset',
              jsonb_build_object('index', 0))
            ->> 'ok'), 'true',
          'web: deleteStatusPreset lands through the op');
select is((select jsonb_array_length(presets) from public.status_settings
            where account_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 1,
          'web: the preset at the index is gone');
select is((select presets -> 0 ->> 'label' from public.status_settings
            where account_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 'vacation',
          'web: the surviving preset kept its order (a re-save moves to the end, like the app)');

-- ── status: work hours ────────────────────────────────────────────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_set_work_hours',
              jsonb_build_object('start', '09:00', 'end', '17:30',
                                 'workdays', '[1,2,3,4,5]'::jsonb))
            ->> 'ok'), 'true',
          'web: setWorkHours lands through the op');
select is((select jsonb_build_object('work_start', work_start, 'work_end', work_end)
           from public.status_settings
           where account_id = '5eed0000-0000-4000-8000-000000000004'::uuid),
          '{"work_start": "09:00", "work_end": "17:30"}'::jsonb,
          'web: the hours landed');
-- No MCP tool calls this op yet, so the twin is the second web writer:
-- absent workdays keeps the Mon–Fri default (the app's fallback).
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_set_work_hours',
              jsonb_build_object('start', '08:00', 'end', '16:00'))
            ->> 'ok'), 'true',
          'web: a second writer lands through the op');
select is((select workdays = '{1,2,3,4,5}' from public.status_settings
            where account_id = '5eed0000-0000-4000-8000-000000000003'::uuid), true,
          'web: absent workdays kept the Mon–Fri default');

-- ── profile: update_me (web clears; agents keep the refusal) ──────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_update_me',
              jsonb_build_object('display_name', 'Mia the Member', 'allow_empty', false))
            -> 'data' ->> 'display_name'), 'Mia the Member',
          'web: updateProfile lands through mcp_update_me');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_update_me',
              jsonb_build_object('display_name', '', 'allow_empty', true))
            -> 'data' ->> 'display_name'), '',
          'web: allow_empty lets the profile form clear the name');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_update_me',
              jsonb_build_object('display_name', '', 'allow_empty', false))$$,
  'ORB_VALIDATION',
  'mcp: agents keep the empty-name refusal without the web key');

-- ── tags: rename_tag with the web's description key ───────────────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_rename_tag',
              jsonb_build_object('tag_id', '5eed0000-0000-4000-8006-0000000000a1'::uuid,
                                 'name', ' Bug ', 'description', '  Something is very broken  '))
            -> 'data' ->> 'name'), 'bug',
          'web: the rename lower-cased and trimmed');
select is((select description from public.tags
            where id = '5eed0000-0000-4000-8006-0000000000a1'::uuid),
          'Something is very broken',
          'web: the description landed trimmed');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_rename_tag',
              jsonb_build_object('tag_id', '5eed0000-0000-4000-8006-0000000000a1'::uuid,
                                 'name', 'bug', 'description', ''))
            -> 'data' ->> 'description'), '',
          'web: an empty description clears it');
select is((select description from public.tags
            where id = '5eed0000-0000-4000-8006-0000000000a1'::uuid), '',
          'web: the cleared description persisted');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_rename_tag',
              jsonb_build_object('tag_id', '5eed0000-0000-4000-8006-0000000000a2'::uuid,
                                 'name', 'nope'))$$,
  'ORB_NOT_FOUND',
  'web: a plain member cannot edit tags (tags_update_admin, one refusal for both)');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_rename_tag',
              jsonb_build_object('tag_id', '5eed0000-0000-4000-8006-0000000000a1'::uuid,
                                 'name', '   '))$$,
  'ORB_VALIDATION',
  'web: the empty-name refusal survives the move');

-- ── teams: the web path vs the MCP path ────────────────────────────────────
-- owner creates a team through mcp_create_team; the MCP twin (the
-- tool the agent runs) must land the same row.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_team',
              jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                 'name', ' Testflight ', 'description', 'The test crew'))
            -> 'data' ->> 'team_id') is not null, true,
          'web: createTeam lands through the op');
select is((select t.name from public.teams t
            where t.name = 'Testflight'), 'Testflight',
          'web: the name landed trimmed');
-- The workspace OWNER is not auto-added; the MCP twin by an ADMIN is.
select is((select count(*)::int from public.team_members tm
            join public.teams t on t.id = tm.team_id
            where t.name = 'Testflight'), 0,
          'web: the ws owner did not become a member (the GitHub org-owner model)');
select is((pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'create_team',
              jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                 'name', 'Design'))
            -> 'data' ->> 'team_id') is not null, true,
          'mcp: the agent path creates the same way');
select is((select tm.role from public.team_members tm
            join public.teams t on t.id = tm.team_id
            where t.name = 'Design' and tm.user_id = '5eed0000-0000-4000-8000-000000000002'::uuid), 'admin',
          'mcp: a non-owner founder became the team admin');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000002'::uuid, 'mcp_create_team',
              jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                 'name', '  '))$$,
  'ORB_VALIDATION',
  'web: a whitespace-only team name is refused (the app rule, both paths)');

-- add_team_member: the workspace-membership gate + the notification.
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_team_member',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000005'::uuid))$$,
  'ORB_VALIDATION',
  'web: adding a non-workspace-member is refused (the app rule)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_team_member',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                 'role', 'admin'))
            ->> 'ok'), 'true',
          'web: addTeamMember lands through the op');
select is((select count(*)::int from pg_temp.notices n
            where n.kind = 'team_added'
              and n.subject_team_id = (select id from public.teams where name = 'Testflight')
              and n.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 1,
          'web: the team_added notification landed in the same transaction');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_team_member',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                 'role', 'member'))
            -> 'notifications' -> 0 ->> 'kind'), 'team_added',
          'web: the op result carries the row for the push fan-out');
select is((select tm.role from public.team_members tm
            where tm.team_id = (select id from public.teams where name = 'Testflight')
              and tm.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 'member',
          'web: a re-add updated the role (upsert, like the app)');

-- set_team_member_role: update-only, no-op on a missing row.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_team_member_role',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                 'role', 'admin'))
            -> 'data' ->> 'updated'), 'true',
          'web: the role change landed');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_team_member_role',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid,
                                 'role', 'admin'))
            -> 'data' ->> 'updated'), 'false',
          'web: a missing member is a no-op, not an error (the app behaviour)');

-- The remaining members for the board-grant tests: Vic (004, a plain
-- member with no access to the Private board) and the ws admin (002).
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_team_member',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))
            ->> 'ok'), 'true',
          'web: Vic joined the team');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_team_member',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000002'::uuid))
            ->> 'ok'), 'true',
          'web: the ws admin joined the team');

-- set_board_team_access on the Private board (…8003-…-0003): only
-- Mia (003) has explicit access — Vic (004) gains through the team,
-- the ws admin (002) never needed it.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_team_access',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                 'team_id', (select id from public.teams where name = 'Testflight'),
                                 'access', 'edit'))
            ->> 'ok'), 'true',
          'web: setBoardTeamAccess grants through the op');
select is((select count(*)::int from pg_temp.notices n
            where n.kind = 'access_granted'
              and n.board_id = '5eed0000-0000-4000-8003-000000000003'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 1,
          'web: the gaining member was notified (the only-way-in rule)');
select is((select count(*)::int from pg_temp.notices n
            where n.kind = 'access_granted'
              and n.board_id = '5eed0000-0000-4000-8003-000000000003'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000002'::uuid), 0,
          'web: the ws admin was NOT notified (role powers, never blocked)');
-- A re-grant (edit -> view) notifies nobody: the members already had
-- their way in — the blocked set is computed BEFORE the upsert, with
-- the team's current grant counted, exactly like the app's writer.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_team_access',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                 'team_id', (select id from public.teams where name = 'Testflight'),
                                 'access', 'view'))
            -> 'notifications'), '[]'::jsonb,
          'web: a re-grant notifies nobody (they could already see it)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_team_access',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                 'team_id', (select id from public.teams where name = 'Testflight'),
                                 'access', null))
            -> 'notifications' -> 0 ->> 'kind'), 'access_revoked',
          'web: the clear carries the losing notifications');
select is((select count(*)::int from public.board_access bta
            where bta.team_id = (select id from public.teams where name = 'Testflight')), 0,
          'web: the clear removed the grant');

-- delete_team: the member-count precondition, then the decommission.
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_team',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight')))$$,
  'ORB_PRECONDITION',
  'web: a team holding members refuses (0068, one rule for both paths)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_remove_team_member',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid))
            -> 'notifications' -> 0 ->> 'kind'), 'team_removed',
          'web: removeTeamMember carries the notification for the push fan-out');
select is((select count(*)::int from pg_temp.notices n
            where n.kind = 'team_removed'
              and n.subject_team_id = (select id from public.teams where name = 'Testflight')
              and n.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), 1,
          'web: the team_removed notification landed in the same transaction');
-- Empty the team, then decommission + reinstate.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_remove_team_member',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000004'::uuid))
            ->> 'ok'), 'true',
          'web: Vic left the team');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_remove_team_member',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight'),
                                 'user_id', '5eed0000-0000-4000-8000-000000000002'::uuid))
            ->> 'ok'), 'true',
          'web: the ws admin left the team');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_team',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight')))
            -> 'data' ->> 'deactivated'), 'true',
          'web: the empty team decommissioned');
select is((select deactivated_at is not null from public.teams
            where name = 'Testflight'), true,
          'web: deactivated_at landed (the row STAYS)');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_reinstate_team',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight')))
            -> 'data' ->> 'reinstated'), 'true',
          'web: reinstateTeam clears the stamp');
select is((select deactivated_at is null from public.teams
            where name = 'Testflight'), true,
          'web: the team is active again');
select throws_like(
  $$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_delete_team',
              jsonb_build_object('team_id', (select id from public.teams where name = 'Testflight')))$$,
  'ORB_FORBIDDEN',
  'web: a plain member cannot decommission (the app gate, both paths)');

select * from finish();
rollback;
