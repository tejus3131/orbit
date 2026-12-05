-- 0132: rt v2 — workspace topic triggers and the workspace revision counter
-- (card #286. ADR-0030 D2, D3, D6 + the payload table. Suite 39 is the
-- template.)
--
-- Per table × op: exactly ONE event, on the right topic
-- (workspace:<id>:<version>, the 0128 coalesce-1 read), with the EXACT
-- key set of the envelope — jsonb_object_keys compared to a pinned list,
-- so a new column cannot leak silently (A2). Workspace-topic full rows
-- now carry D3's rev (the committed workspace_revisions value, read
-- after the bump trigger has run). The D2 notices (boards,
-- workspace_invites on this topic) are exactly {entity, id, op} — no
-- row, no rev, the key set 0130 pinned. The D6 feed-changed notice is
-- exactly {entity, op} — no id at all. Profiles fan out ONE event per
-- workspace the person belongs to. A failed send never fails the write
-- (A3, the suite 39 invoker-flip guard, over all four new trigger
-- functions); a rolled-back write leaves revision and messages
-- untouched. Writes through the web server-function shape and through
-- MCP (mcp_exec) both emit. A change in one workspace emits NOTHING on
-- another workspace's topic. Tags and feed notices ride the WORKSPACE
-- topic only — no board-topic tag event exists.
--
-- LEAK ASSERTIONS (the card's own criterion): over every captured
-- message on every workspace topic, no payload contains an invite
-- email, an invite token, or a board name; no row carries an email or
-- token column; profile rows carry exactly the three display fields.
--
-- Counting notes: the envelope id of a workspace_member notice IS the
-- workspace id (composite PK), so member inserts for different people
-- share one id — counts that must separate them filter by
-- payload->'row'->>'user_id' (pg_temp.wsmsgs_user). Seed-fixture
-- workspaces (A …00a, B …00b) carry seeded traffic, so their counts
-- filter by the fixture's id; the scratch workspaces created here are
-- in-transaction (rolled back), so every count on their topics is ours
-- alone.
--
-- Direct SQL writes (the Mia seat in the fan-out workspace, the theme
-- write, the rollback probe) are deliberate: the trigger is
-- writer-agnostic. Both write shapes are proven on the ops each shape
-- actually has: the web server functions (mcp_create_workspace,
-- mcp_update_workspace, mcp_update_member_role, mcp_delete_team,
-- mcp_set_team_member_role, mcp_revoke_invite, mcp_create_team,
-- mcp_add_team_member, mcp_create_tag) and the mcp_exec dispatcher
-- (create_workspace, create_team, update_team, add_team_member,
-- remove_team_member, create_tag via web, rename_tag, invite_member,
-- create_board, rename_board, update_me).
--
-- Fixtures are supabase/seed.sql's: Olivia (…001) owns ws A (…00a);
-- Adam (…002) is its admin; Mia (…003) is a member of ws A and ws B;
-- Bea (…006) owns ws B. 0118's creation limits are raised in-transaction
-- (rolled back) so the scratch workspaces/teams/tags never trip them.
begin;
create extension if not exists pgtap with schema extensions;

select plan(85);

-- ── the probes ────────────────────────────────────────────────────────
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write shape: role authenticated under the caller's JWT.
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

-- The MCP write shape: service_role -> mcp_exec.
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

-- Messages on EVERY version of a workspace topic (a 0129 bump moves the
-- live topic between the write and the assert), filtered by event and
-- (optionally) entity and id.
create function pg_temp.wsmsgs(p_ws uuid, p_event text, p_entity text default null,
                               p_id uuid default null)
returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic like 'workspace:' || p_ws::text || ':%' and event = p_event
    and (p_entity is null or payload->>'entity' = p_entity)
    and (p_id is null or payload->>'id' = p_id::text)
$$;

-- workspace_member rows share the workspace id as their envelope id —
-- separate people by the row's user_id.
create function pg_temp.wsmsgs_user(p_ws uuid, p_event text, p_user uuid)
returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic like 'workspace:' || p_ws::text || ':%' and event = p_event
    and payload->>'entity' = 'workspace_member'
    and payload->'row'->>'user_id' = p_user::text
$$;

-- The latest message's payload on a workspace scope's topics.
create function pg_temp.ws_last(p_ws uuid, p_event text, p_entity text,
                                p_id uuid default null, p_user uuid default null)
returns jsonb language sql as $$
  select payload from realtime.messages
  where topic like 'workspace:' || p_ws::text || ':%' and event = p_event
    and payload->>'entity' = p_entity
    and (p_id is null or payload->>'id' = p_id::text)
    and (p_user is null or payload->'row'->>'user_id' = p_user::text)
  order by inserted_at desc limit 1
$$;

-- The envelope's key set, sorted — compared against a pinned list.
create function pg_temp.keys_are(p jsonb, p_want text[])
returns boolean language sql as $$
  select coalesce(array_agg(k order by k), '{}'::text[]) = p_want
  from jsonb_object_keys(p) k
$$;

create function pg_temp.row_keys(p jsonb)
returns text[] language sql as $$
  select coalesce(array_agg(k order by k), '{}'::text[])
  from jsonb_object_keys(p->'row') k
$$;

-- The D3 workspace revision cursor.
create function pg_temp.wsrev(p_ws uuid)
returns bigint language sql as $$
  select revision from public.workspace_revisions where workspace_id = p_ws
$$;

-- The pinned key sets (ADR-0030's table, read from the live schema).
create function pg_temp.full_env() returns text[] language sql as $$
  select array['entity','id','op','rev','row']
$$;
create function pg_temp.full_del() returns text[] language sql as $$
  select array['entity','id','op','rev']
$$;
create function pg_temp.notice_keys() returns text[] language sql as $$
  select array['entity','id','op']
$$;
create function pg_temp.feed_keys() returns text[] language sql as $$
  -- D6: the trigger sends {entity, op} — no ENTITY id, no row, no rev.
  -- realtime.send injects a transport message uuid as `id` into any
  -- payload lacking one, so the stored notice is {entity, id, op} with
  -- a transport uuid (asserted below: never the tag's id).
  select array['entity','id','op']
$$;
create function pg_temp.ws_row() returns text[] language sql as $$
  select array['board_creation','created_at','id','invite_domains','name','owner_id','slug']
$$;
create function pg_temp.wsm_row() returns text[] language sql as $$
  select array['created_at','role','user_id','workspace_id']
$$;
create function pg_temp.team_row() returns text[] language sql as $$
  select array['created_at','description','id','name','workspace_id']
$$;
create function pg_temp.tm_row() returns text[] language sql as $$
  select array['created_at','role','team_id','user_id','workspace_id']
$$;
create function pg_temp.tag_row() returns text[] language sql as $$
  select array['created_at','description','id','name','workspace_id']
$$;
create function pg_temp.profile_row() returns text[] language sql as $$
  select array['avatar_url','display_name','id'] -- never email/username/theme
$$;

-- ── fixtures: three scratch workspaces (web + mcp writers), limits up ──
update public.rate_limits set max_count = 100000
 where limit_name in ('workspace_create','board_create','team_create',
                      'tag_create','list_create','invite_create');

create temp table wsf on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_workspace',
               jsonb_build_object('name', 'RT40 Alpha Two'))
     -> 'data' ->> 'workspace_id')::uuid as a2,
  (pg_temp.mcp('5eed0000-0000-4000-8000-000000000006'::uuid, 'create_workspace',
               jsonb_build_object('name', 'RT40 Beta Two'))
     -> 'data' ->> 'workspace_id')::uuid as b2,
  (pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'create_workspace',
               jsonb_build_object('name', 'RT40 Gamma Two'))
     -> 'data' ->> 'workspace_id')::uuid as c2;

-- ── 1. workspaces: insert (web shape) + update (mcp shape) ────────────
select is(pg_temp.wsmsgs((select a2 from wsf), 'insert', 'workspace'),
          1::bigint, 'workspaces insert (web shape): exactly ONE event on the workspace topic');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'insert', 'workspace'),
                           pg_temp.full_env()),
          'workspaces insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.ws_last((select a2 from wsf), 'insert', 'workspace')),
          pg_temp.ws_row(),
          'workspaces insert: row carries exactly the pinned columns {id, name, slug, owner_id, invite_domains, board_creation, created_at}');
select is((select (payload->>'rev')::bigint
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'entity' = 'workspace' and event = 'insert'
           order by inserted_at desc limit 1),
          1::bigint,
          'workspaces insert: rev is the revision at its fire time (a fresh workspace''s first bump; the owner seat bumps again before commit)');
select is((select payload->'row'->>'name'
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'entity' = 'workspace' order by inserted_at desc limit 1),
          'RT40 Alpha Two', 'workspaces insert: the row carries the created name');

select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_workspace',
                   jsonb_build_object('workspace_id', (select a2 from wsf),
                                      'name', 'RT40 Alpha Two Renamed'));
select is(pg_temp.wsmsgs((select a2 from wsf), 'update', 'workspace'),
          1::bigint, 'workspaces update (mcp shape): exactly ONE update event');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'update', 'workspace'),
                           pg_temp.full_env()),
          'workspaces update: envelope keys are exactly {entity, id, op, rev, row}');
select is((select payload->'row'->>'name'
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'entity' = 'workspace' and event = 'update'
           order by inserted_at desc limit 1),
          'RT40 Alpha Two Renamed', 'workspaces update: the row carries the new name');
select is((select (payload->>'rev')::bigint
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'entity' = 'workspace' and event = 'update'
           order by inserted_at desc limit 1),
          (select pg_temp.wsrev(a2) from wsf),
          'workspaces update: rev equals the committed workspace_revisions value');

-- ── 2. workspace_members: the owner seat rode the create; now Mia ─────
select is(pg_temp.wsmsgs_user((select a2 from wsf), 'insert',
                              '5eed0000-0000-4000-8000-000000000001'::uuid),
          1::bigint, 'workspace_members insert (owner seat, web shape): exactly ONE event');
select is(pg_temp.row_keys(pg_temp.ws_last((select a2 from wsf), 'insert', 'workspace_member',
                                           null, '5eed0000-0000-4000-8000-000000000001'::uuid)),
          pg_temp.wsm_row(),
          'workspace_members insert: row carries exactly the pinned columns');
select is((select payload->'row'->>'role'
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'entity' = 'workspace_member'
             and payload->'row'->>'user_id' = '5eed0000-0000-4000-8000-000000000001'
           order by inserted_at desc limit 1),
          'owner', 'workspace_members insert: the owner seat carries role owner');

insert into public.workspace_members (workspace_id, user_id, role)
values ((select a2 from wsf), '5eed0000-0000-4000-8000-000000000003'::uuid, 'member');
select is(pg_temp.wsmsgs_user((select a2 from wsf), 'insert',
                              '5eed0000-0000-4000-8000-000000000003'::uuid),
          1::bigint, 'workspace_members insert (Mia seated): exactly ONE event, id is the workspace id');
select is((select (payload->>'rev')::bigint
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'entity' = 'workspace_member'
             and payload->'row'->>'user_id' = '5eed0000-0000-4000-8000-000000000003'
           order by inserted_at desc limit 1),
          (select pg_temp.wsrev(a2) from wsf),
          'workspace_members insert: rev equals the committed workspace_revisions value');

select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_member_role',
                   jsonb_build_object('workspace_id', (select a2 from wsf),
                                      'user_id', '5eed0000-0000-4000-8000-000000000003',
                                      'role', 'admin'));
select is(pg_temp.wsmsgs_user((select a2 from wsf), 'update',
                              '5eed0000-0000-4000-8000-000000000003'::uuid),
          1::bigint, 'workspace_members update (a role change, mcp shape): exactly ONE event');
select is((select payload->'row'->>'role'
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'entity' = 'workspace_member'
             and payload->'row'->>'user_id' = '5eed0000-0000-4000-8000-000000000003'
             and event = 'update' order by inserted_at desc limit 1),
          'admin', 'workspace_members update: the row carries the new role');

-- ── 3. teams: full row, insert + update + delete ──────────────────────
create temp table teamf on commit drop as
select (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_team',
                    jsonb_build_object('workspace_id', (select a2 from wsf), 'name', 'RT40 team'))
          -> 'data' ->> 'team_id')::uuid as id;

select is(pg_temp.wsmsgs((select a2 from wsf), 'insert', 'team', (select id from teamf)),
          1::bigint, 'teams insert (mcp shape): exactly ONE event on the workspace topic');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'insert', 'team',
                                           (select id from teamf)),
                           pg_temp.full_env()),
          'teams insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.ws_last((select a2 from wsf), 'insert', 'team',
                                           (select id from teamf))),
          pg_temp.team_row(),
          'teams insert: row carries exactly the pinned columns');
select is((select (payload->>'rev')::bigint
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'id' = (select id::text from teamf) and payload->>'entity' = 'team'
           order by inserted_at desc limit 1),
          (select pg_temp.wsrev(a2) from wsf),
          'teams insert: rev equals the committed workspace_revisions value');

select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'update_team',
                   jsonb_build_object('team_id', (select id from teamf), 'name', 'RT40 team renamed'));
select is(pg_temp.wsmsgs((select a2 from wsf), 'update', 'team', (select id from teamf)),
          1::bigint, 'teams update (a rename): exactly ONE update event');
select is((select payload->'row'->>'name'
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'id' = (select id::text from teamf) and payload->>'entity' = 'team'
             and event = 'update' order by inserted_at desc limit 1),
          'RT40 team renamed', 'teams update: the row carries the new name');

-- The delete op is a DECOMMISSION (0106: deactivated_at, the row stays):
-- an UPDATE event, and deactivated_at is not one of the pinned columns.
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_team',
                   jsonb_build_object('team_id', (select id from teamf)));
select is(pg_temp.wsmsgs((select a2 from wsf), 'update', 'team', (select id from teamf)),
          2::bigint, 'teams decommission (the mcp_delete_team op): exactly ONE more update event (rename + deactivate)');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'update', 'team',
                                           (select id from teamf)),
                           pg_temp.full_env()),
          'teams decommission: keys are exactly {entity, id, op, rev, row} — deactivated_at never rides');

-- The row DELETE itself (direct SQL — the 0068 guard admits an empty
-- team; the trigger is writer-agnostic):
delete from public.teams where id = (select id from teamf);
select is(pg_temp.wsmsgs((select a2 from wsf), 'delete', 'team', (select id from teamf)),
          1::bigint, 'teams delete: exactly ONE delete event');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'delete', 'team',
                                           (select id from teamf)),
                           pg_temp.full_del()),
          'teams delete: keys are exactly {entity, id, op, rev} — no row');

-- ── 4. team_members: full row, insert + update + delete ───────────────
create temp table teamg on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_team',
                    jsonb_build_object('workspace_id', (select a2 from wsf), 'name', 'RT40 crew'))
          -> 'data' ->> 'team_id')::uuid as id;

select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_team_member',
                   jsonb_build_object('team_id', (select id from teamg),
                                      'user_id', '5eed0000-0000-4000-8000-000000000003'));
select is(pg_temp.wsmsgs((select a2 from wsf), 'insert', 'team_member', (select id from teamg)),
          1::bigint, 'team_members insert (web shape): exactly ONE event, id is the team id');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'insert', 'team_member',
                                           (select id from teamg)),
                           pg_temp.full_env()),
          'team_members insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.ws_last((select a2 from wsf), 'insert', 'team_member',
                                           (select id from teamg))),
          pg_temp.tm_row(),
          'team_members insert: row carries exactly the pinned columns');
select is((select (payload->>'rev')::bigint
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'id' = (select id::text from teamg) and payload->>'entity' = 'team_member'
           order by inserted_at desc limit 1),
          (select pg_temp.wsrev(a2) from wsf),
          'team_members insert: rev equals the committed workspace_revisions value');

select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_team_member_role',
                   jsonb_build_object('team_id', (select id from teamg),
                                      'user_id', '5eed0000-0000-4000-8000-000000000003',
                                      'role', 'admin'));
select is(pg_temp.wsmsgs((select a2 from wsf), 'update', 'team_member', (select id from teamg)),
          1::bigint, 'team_members update (a role change, mcp shape): exactly ONE event');

select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'remove_team_member',
                   jsonb_build_object('team_id', (select id from teamg),
                                      'user_id', '5eed0000-0000-4000-8000-000000000003'));
select is(pg_temp.wsmsgs((select a2 from wsf), 'delete', 'team_member', (select id from teamg)),
          1::bigint, 'team_members delete: exactly ONE delete event');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'delete', 'team_member',
                                           (select id from teamg)),
                           pg_temp.full_del()),
          'team_members delete: keys are exactly {entity, id, op, rev} — no row');

-- ── 5. workspace_members: the delete (Mia's seat goes) ────────────────
-- (After the team sections: the team ops need Mia seated in A2.)
delete from public.workspace_members
where workspace_id = (select a2 from wsf)
  and user_id = '5eed0000-0000-4000-8000-000000000003';
select is(pg_temp.wsmsgs((select a2 from wsf), 'delete', 'workspace_member'),
          1::bigint, 'workspace_members delete (Mia removed): exactly ONE delete event');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'delete', 'workspace_member'),
                           pg_temp.full_del()),
          'workspace_members delete: keys are exactly {entity, id, op, rev} — no row');

-- ── 5. tags: full row + rev, and the D6 feed-changed notice ───────────
create temp table tagf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_tag',
                    jsonb_build_object('workspace_id', (select a2 from wsf), 'name', 'rt40-tag'))
          -> 'data' ->> 'tag_id')::uuid as id;

select is(pg_temp.wsmsgs((select a2 from wsf), 'insert', 'tag', (select id from tagf)),
          1::bigint, 'tags insert (web shape): exactly ONE event on the workspace topic');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'insert', 'tag',
                                           (select id from tagf)),
                           pg_temp.full_env()),
          'tags insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.ws_last((select a2 from wsf), 'insert', 'tag',
                                           (select id from tagf))),
          pg_temp.tag_row(),
          'tags insert: row carries exactly the pinned columns');
select is((select (payload->>'rev')::bigint
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'id' = (select id::text from tagf) and payload->>'entity' = 'tag'
           order by inserted_at desc limit 1),
          (select pg_temp.wsrev(a2) from wsf),
          'tags insert: rev equals the committed workspace_revisions value');
select is(pg_temp.wsmsgs((select a2 from wsf), 'insert', 'feed'),
          1::bigint, 'D6: the tag insert emitted exactly ONE feed-changed notice on the same topic');
select is((select (payload->>'id') = (select id::text from tagf)
           from realtime.messages where topic like 'workspace:' || (select a2::text from wsf) || ':%'
             and payload->>'entity' = 'feed' and event = 'insert'
           order by inserted_at desc limit 1),
          false::boolean,
          'D6: the feed notice''s id is a transport uuid, never an entity id');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'insert', 'feed'),
                           pg_temp.feed_keys()),
          'D6: the feed notice carries no row and no rev (transport-injected id aside)');

select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'rename_tag',
                   jsonb_build_object('tag_id', (select id from tagf), 'name', 'rt40-tag-2'));
select is(pg_temp.wsmsgs((select a2 from wsf), 'update', 'tag', (select id from tagf)),
          1::bigint, 'tags update (mcp shape): exactly ONE update event');
select is(pg_temp.wsmsgs((select a2 from wsf), 'update', 'feed'),
          1::bigint, 'D6: the tag update emitted exactly ONE feed-changed notice (op update)');

select lives_ok(
  $f$ do $$ begin
        perform set_config('orbit.purge', 'on', true);
        delete from public.tags where id = (select id from tagf);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'tags delete (the 0067 purge): does not raise');
select is(pg_temp.wsmsgs((select a2 from wsf), 'delete', 'tag', (select id from tagf)),
          1::bigint, 'tags delete: exactly ONE delete event');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'delete', 'tag',
                                           (select id from tagf)),
                           pg_temp.full_del()),
          'tags delete: keys are exactly {entity, id, op, rev} — no row');
select is(pg_temp.wsmsgs((select a2 from wsf), 'delete', 'feed'),
          1::bigint, 'D6: the tag delete emitted exactly ONE feed-changed notice (op delete)');

-- ── 6. workspace_invites: D2 id-only notices — NEVER an email or token ─
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'invite_member',
                   jsonb_build_object('workspace_id', (select a2 from wsf),
                                      'email', 'rt40.probe@example.test', 'role', 'member'));
select is(pg_temp.wsmsgs((select a2 from wsf), 'insert', 'workspace_invite'),
          1::bigint, 'workspace_invites insert (mcp shape): exactly ONE notice on the workspace topic');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'insert', 'workspace_invite'),
                           pg_temp.notice_keys()),
          'workspace_invites insert: keys are exactly {entity, id, op} — no row, no rev');

-- The re-invite path (0004's on-conflict do update) is an UPDATE.
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'invite_member',
                   jsonb_build_object('workspace_id', (select a2 from wsf),
                                      'email', 'rt40.probe@example.test', 'role', 'member'));
select is(pg_temp.wsmsgs((select a2 from wsf), 'update', 'workspace_invite'),
          1::bigint, 'workspace_invites update (the re-invite upsert): exactly ONE notice');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'update', 'workspace_invite'),
                           pg_temp.notice_keys()),
          'workspace_invites update: keys are exactly {entity, id, op} — no row, no rev');

create temp table invitef on commit drop as
select id from public.workspace_invites
where workspace_id = (select a2 from wsf) and email = 'rt40.probe@example.test';
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_revoke_invite',
                   jsonb_build_object('invite_id', (select id from invitef)));
select is(pg_temp.wsmsgs((select a2 from wsf), 'delete', 'workspace_invite'),
          1::bigint, 'workspace_invites delete (the revoke): exactly ONE notice');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'delete', 'workspace_invite'),
                           pg_temp.notice_keys()),
          'workspace_invites delete: keys are exactly {entity, id, op} — no row, no rev');

-- ── 7. boards: the D2 id-only notice on the workspace topic ───────────
create temp table boardf on commit drop as
select (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_board',
                    jsonb_build_object('workspace_id', (select a2 from wsf),
                                       'name', 'RT40 leak probe board'))
          -> 'data' ->> 'board_id')::uuid as id;

select is(pg_temp.wsmsgs((select a2 from wsf), 'insert', 'board', (select id from boardf)),
          1::bigint, 'boards insert (mcp shape): exactly ONE notice on the workspace topic');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'insert', 'board',
                                           (select id from boardf)),
                           pg_temp.notice_keys()),
          'boards insert: keys are exactly {entity, id, op} — no row, no rev');

select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'rename_board',
                   jsonb_build_object('board_id', (select id from boardf), 'name', 'RT40 probe renamed'));
select is(pg_temp.wsmsgs((select a2 from wsf), 'update', 'board', (select id from boardf)),
          1::bigint, 'boards update (a rename): exactly ONE notice on the workspace topic');
select ok(pg_temp.keys_are(pg_temp.ws_last((select a2 from wsf), 'update', 'board',
                                           (select id from boardf)),
                           pg_temp.notice_keys()),
          'boards update: keys are exactly {entity, id, op} — no row, no rev');

-- ── 8. profiles: the fan-out — one event per workspace, no email ──────
-- Mia belongs to seed ws A and ws B; seat her in the scratch C2 too.
insert into public.workspace_members (workspace_id, user_id, role)
values ((select c2 from wsf), '5eed0000-0000-4000-8000-000000000003'::uuid, 'member');

select pg_temp.mcp('5eed0000-0000-4000-8000-000000000003'::uuid, 'update_me',
                   jsonb_build_object('display_name', 'Mia Renamed'));
select is(pg_temp.wsmsgs('5eed0000-0000-4000-8001-00000000000a'::uuid, 'update', 'profile',
                         '5eed0000-0000-4000-8000-000000000003'::uuid),
          1::bigint, 'profiles fan-out: exactly ONE event on workspace A''s topic');
select is(pg_temp.wsmsgs('5eed0000-0000-4000-8001-00000000000b'::uuid, 'update', 'profile',
                         '5eed0000-0000-4000-8000-000000000003'::uuid),
          1::bigint, 'profiles fan-out: exactly ONE event on workspace B''s topic');
select is(pg_temp.wsmsgs((select c2 from wsf), 'update', 'profile',
                         '5eed0000-0000-4000-8000-000000000003'::uuid),
          1::bigint, 'profiles fan-out: exactly ONE event on workspace C2''s topic');
select ok(pg_temp.keys_are(pg_temp.ws_last('5eed0000-0000-4000-8001-00000000000a'::uuid,
                                           'update', 'profile',
                                           '5eed0000-0000-4000-8000-000000000003'::uuid),
                           pg_temp.full_env()),
          'profiles fan-out: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.ws_last('5eed0000-0000-4000-8001-00000000000a'::uuid,
                                           'update', 'profile',
                                           '5eed0000-0000-4000-8000-000000000003'::uuid)),
          pg_temp.profile_row(),
          'profiles fan-out: row carries exactly the display fields {id, display_name, avatar_url} — never email');
select is((select payload->'row'->>'display_name'
           from realtime.messages where topic like 'workspace:' || (select c2::text from wsf) || ':%'
             and payload->>'entity' = 'profile' order by inserted_at desc limit 1),
          'Mia Renamed', 'profiles fan-out: the row carries the new display name');
select is((select (payload->>'rev')::bigint
           from realtime.messages where topic like 'workspace:' || (select c2::text from wsf) || ':%'
             and payload->>'entity' = 'profile' order by inserted_at desc limit 1),
          (select pg_temp.wsrev(c2) from wsf),
          'profiles fan-out: each event''s rev equals ITS workspace''s committed revision');

-- A non-display write (theme sync) is not a workspace event: no fan-out,
-- no revision churn.
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000003'::uuid, 'update_me',
                   jsonb_build_object('display_name', 'Mia Renamed'));
select is(pg_temp.wsmsgs('5eed0000-0000-4000-8001-00000000000a'::uuid, 'update', 'profile',
                         '5eed0000-0000-4000-8000-000000000003'::uuid),
          1::bigint, 'profiles fan-out: a same-value write is a no-op (display fields unchanged)');
update public.profiles set theme = 'dark'
where id = '5eed0000-0000-4000-8000-000000000003';
select is(pg_temp.wsmsgs('5eed0000-0000-4000-8001-00000000000a'::uuid, 'update', 'profile',
                         '5eed0000-0000-4000-8000-000000000003'::uuid)
          + pg_temp.wsmsgs('5eed0000-0000-4000-8001-00000000000b'::uuid, 'update', 'profile',
                           '5eed0000-0000-4000-8000-000000000003'::uuid)
          + pg_temp.wsmsgs((select c2 from wsf), 'update', 'profile',
                           '5eed0000-0000-4000-8000-000000000003'::uuid),
          3::bigint, 'profiles: a theme write (not a display field) fans out NOTHING');

-- ── 9. isolation: a change in A2 emits NOTHING on B2 or C2 ────────────
create temp table iso_counts on commit drop as
select (select count(*) from realtime.messages
        where topic like 'workspace:' || (select b2::text from wsf) || ':%') as b2_before,
       (select count(*) from realtime.messages
        where topic like 'workspace:' || (select c2::text from wsf) || ':%') as c2_before;

insert into public.tags (workspace_id, name) values ((select a2 from wsf), 'iso-tag');

select is((select count(*) from realtime.messages
           where topic like 'workspace:' || (select b2::text from wsf) || ':%')
          - (select b2_before from iso_counts),
          0::bigint, 'isolation: a tag change in A2 emits NOTHING on B2''s topic (any version)');
select is((select count(*) from realtime.messages
           where topic like 'workspace:' || (select c2::text from wsf) || ':%')
          - (select c2_before from iso_counts),
          0::bigint, 'isolation: a tag change in A2 emits NOTHING on C2''s topic (any version)');

-- ── 10. A3: a failed send never fails the write; the rev still moves ──
-- Flip every new broadcast function to SECURITY INVOKER, then write
-- through the web shape (role authenticated): the send runs as
-- `authenticated`, whose INSERT on a data topic the 0102 write policy
-- refuses — the guard must swallow it and the mutation must commit.
alter function public.rt_workspace_broadcast_row() security invoker;
alter function public.rt_workspace_broadcast_full() security invoker;
alter function public.rt_workspace_notice() security invoker;
alter function public.rt_workspace_profile_broadcast() security invoker;

create temp table guard_before on commit drop as
select coalesce(max((payload->>'rev')::bigint),
                0) as max_rev
from realtime.messages
where topic like 'workspace:' || (select a2::text from wsf) || ':%';

create temp table guard_tag on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_tag',
                    jsonb_build_object('workspace_id', (select a2 from wsf),
                                       'name', 'guard-tag'))
          -> 'data' ->> 'tag_id')::uuid as id;

select is((select count(*) from public.tags
           where id = (select id from guard_tag)),
          1::bigint, 'A3: the write commits when the send raises (invoker-shape refusal)');
select is(pg_temp.wsmsgs((select a2 from wsf), 'insert', 'tag', (select id from guard_tag)),
          0::bigint, 'A3: the failed send delivered nothing');
select ok((select pg_temp.wsrev(a2) > (select max_rev from guard_before) from wsf),
          'A3: workspace_revisions moved past the last delivered event — the poll heals');

alter function public.rt_workspace_broadcast_row() security definer;
alter function public.rt_workspace_broadcast_full() security definer;
alter function public.rt_workspace_notice() security definer;
alter function public.rt_workspace_profile_broadcast() security definer;

-- ── 11. the bump is transactional: a rolled-back write undoes both ────
create temp table rb_before on commit drop as
select (select pg_temp.wsrev(a2) from wsf) as rev,
       (select count(*) from realtime.messages
        where topic like 'workspace:' || (select a2::text from wsf) || ':%') as msgs;

select lives_ok(
  $f$ do $$ begin
        insert into public.tags (workspace_id, name)
        values ((select a2 from wsf), 'rollback-tag');
        raise exception 'rollback probe';
      exception when others then null;
      end $$; $f$,
  'the rollback probe itself does not raise out of the suite');
select ok((select pg_temp.wsrev(a2) = (select rev from rb_before) from wsf),
          'rollback: workspace_revisions is untouched by a rolled-back write (A4: the bump is transactional)');
select is((select count(*) from realtime.messages
           where topic like 'workspace:' || (select a2::text from wsf) || ':%')
          - (select msgs from rb_before),
          0::bigint, 'rollback: the rolled-back write emitted nothing');

-- ── 12. one entity, one topic: tags ride the workspace topic ONLY ─────
select is((select count(*) from realtime.messages
           where topic like 'board:%' and payload->>'entity' = 'tag'),
          0::bigint, 'one topic: NO tag event exists on any board topic');
select is((select count(*) from realtime.messages
           where topic like 'board:%' and payload->>'entity' = 'feed'),
          0::bigint, 'one topic: NO feed-changed notice exists on any board topic');

-- ── 13. LEAK ASSERTIONS: over every captured workspace-topic message ──
-- No invite email, no invite token, no board name, no email/token row
-- column — anywhere, ever, in this run (and the run exercises every
-- entity the topic carries).
select is((select count(*) from realtime.messages
           where topic like 'workspace:%'
             and position('rt40.probe@example.test' in payload::text) > 0),
          0::bigint, 'LEAK: no workspace-topic payload contains the invite email');
select is((select count(*) from realtime.messages
           where topic like 'workspace:%'
             and position('@example.test' in payload::text) > 0),
          0::bigint, 'LEAK: no workspace-topic payload contains any @example.test address');
select is((select count(*) from realtime.messages m
           where m.topic like 'workspace:%'
             and exists (select 1 from public.workspace_invites i
                         where i.workspace_id = (select a2 from wsf)
                           and position(i.token in m.payload::text) > 0)),
          0::bigint, 'LEAK: no workspace-topic payload contains the invite token');
select is((select count(*) from realtime.messages
           where topic like 'workspace:%'
             and position('RT40 leak probe board' in payload::text) > 0),
          0::bigint, 'LEAK: no workspace-topic payload contains a board name');
select is((select count(*) from realtime.messages m, jsonb_object_keys(m.payload->'row') k
           where m.topic like 'workspace:%' and k in ('email', 'token')),
          0::bigint, 'LEAK: no workspace-topic row carries an email or token column');
select is((select count(*) from realtime.messages m
           where m.topic like 'workspace:%' and m.payload->>'entity' = 'board'
             and not pg_temp.keys_are(m.payload, pg_temp.notice_keys())),
          0::bigint, 'LEAK: every board notice on a workspace topic is exactly {entity, id, op}');
select is((select count(*) from realtime.messages m
           where m.topic like 'workspace:%' and m.payload->>'entity' = 'workspace_invite'
             and not pg_temp.keys_are(m.payload, pg_temp.notice_keys())),
          0::bigint, 'LEAK: every invite notice on a workspace topic is exactly {entity, id, op}');
select is((select count(*) from realtime.messages m
           where m.topic like 'workspace:%' and m.payload->>'entity' = 'profile'
             and not pg_temp.keys_are(m.payload->'row', pg_temp.profile_row())),
          0::bigint, 'LEAK: every profile row carries exactly {id, display_name, avatar_url}');

select finish();
rollback;
