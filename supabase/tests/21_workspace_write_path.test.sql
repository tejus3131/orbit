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

select plan(34);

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
select is((select emoji from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000001'::uuid), '🚀',
          'web: the emoji row landed');
select is((select dnd from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000001'::uuid), true,
          'web: dnd landed');
select ok((select clear_at > now() and clear_at < now() + interval '31 minutes'
           from public.user_status
           where user_id = '5eed0000-0000-4000-8000-000000000001'::uuid),
          'web: minutes armed the self-clearing window');
select is((pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'set_status',
              jsonb_build_object('emoji', '☕', 'label', 'focus'))
            -> 'data' ->> 'emoji'), '☕',
          'mcp: set_status lands through mcp_exec');
select is((select clear_at is null from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000002'::uuid), true,
          'mcp: no minutes key, no expiry');
-- The absent-minutes rule: a web re-set without the key keeps the window.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_status',
              jsonb_build_object('emoji', '🚀', 'label', 'still shipping', 'dnd', true))
            -> 'data' ->> 'emoji'), '🚀',
          'web: a re-set without minutes is allowed');
select ok((select clear_at is not null from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000001'::uuid),
          'web: the absent minutes key kept the armed window');
-- minutes: null clears it (the web's "no limit" write).
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_status',
              jsonb_build_object('emoji', '🚀', 'label', 'shipping', 'dnd', true,
                                 'minutes', null))
            -> 'data' ->> 'emoji'), '🚀',
          'web: a null minutes write is allowed');
select is((select clear_at is null from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000001'::uuid), true,
          'web: minutes null cleared the window');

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
select is((select jsonb_array_length(presets) from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 2,
          'web: re-saving replaced, not appended');
select is((select presets @> '[{"emoji":"🏝️","label":"vacation","dnd":false}]'::jsonb
           from public.user_status
           where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), true,
          'web: the replacement carried the new dnd');
-- The cap: nine distinct presets keep the first eight (the app's slice).
insert into public.user_status (user_id, presets)
values ('5eed0000-0000-4000-8000-000000000005'::uuid,
        (select jsonb_agg(jsonb_build_object('emoji', 'e' || n, 'label', 'l' || n, 'dnd', false))
         from generate_series(1, 8) as n));
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_save_status_preset',
              jsonb_build_object('emoji', 'NEW', 'label', 'ninth', 'dnd', false))
            ->> 'ok'), 'true',
          'web: a ninth preset save is allowed');
select is((select jsonb_array_length(presets) from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000005'::uuid), 8,
          'web: the list keeps its first eight (the app cap)');
select is((select presets @> '[{"emoji":"e1","label":"l1","dnd":false}]'::jsonb
           from public.user_status
           where user_id = '5eed0000-0000-4000-8000-000000000005'::uuid), true,
          'web: the oldest presets survived the cap');
-- Delete by zero-based index.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_delete_status_preset',
              jsonb_build_object('index', 0))
            ->> 'ok'), 'true',
          'web: deleteStatusPreset lands through the op');
select is((select jsonb_array_length(presets) from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 1,
          'web: the preset at the index is gone');
select is((select presets -> 0 ->> 'label' from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 'vacation',
          'web: the surviving preset kept its order (a re-save moves to the end, like the app)');

-- ── status: work hours ────────────────────────────────────────────────────
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_set_work_hours',
              jsonb_build_object('start', '09:00', 'end', '17:30',
                                 'workdays', '[1,2,3,4,5]'::jsonb))
            ->> 'ok'), 'true',
          'web: setWorkHours lands through the op');
select is((select jsonb_build_object('work_start', work_start, 'work_end', work_end)
           from public.user_status
           where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid),
          '{"work_start": "09:00", "work_end": "17:30"}'::jsonb,
          'web: the hours landed');
-- No MCP tool calls this op yet, so the twin is the second web writer:
-- absent workdays keeps the Mon–Fri default (the app's fallback).
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_set_work_hours',
              jsonb_build_object('start', '08:00', 'end', '16:00'))
            ->> 'ok'), 'true',
          'web: a second writer lands through the op');
select is((select workdays = '{1,2,3,4,5}' from public.user_status
            where user_id = '5eed0000-0000-4000-8000-000000000003'::uuid), true,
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

select * from finish();
rollback;
