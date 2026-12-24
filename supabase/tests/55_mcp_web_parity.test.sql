-- #353: the abilities the web app had and MCP did not. The operations'
-- own rules are tested with the web paths (05, 13, 21, 22, 30, 31, ...);
-- this file pins what is new: the dispatcher knows them, the permission a
-- connection needs, and the operations written for MCP. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

-- Ada owns workspace A, Mia is a member of it.
create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('ada', '5eed0000-0000-4000-8000-000000000001'),
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
grant select, insert on ids to service_role, authenticated;

create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
create function pg_temp.mcp(p_user text, p_op text, p_arg jsonb default '{}', p_ops text[] default null) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id(p_user), p_op, p_arg,
    case when p_ops is not null then array[pg_temp.id('ws')] end,
    case when p_ops is not null then jsonb_build_object(pg_temp.id('ws')::text, to_jsonb(p_ops)) end) into r;
  set local role service_role;
  return r->'data';
end $$;

insert into ids select 'board', (pg_temp.mcp('ada', 'create_board',
  jsonb_build_object('name', 'Parity board', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'team', (pg_temp.mcp('ada', 'create_team',
  jsonb_build_object('name', 'Parity team', 'workspace_id', pg_temp.id('ws')))->>'team_id')::uuid;

-- ── every new op asks the connection for its own permission ─────────────
select throws_ok(format($$select pg_temp.mcp('ada', %L, %L::jsonb, array['get_board'])$$, op, arg::text),
                 'P0001', 'ORB_OUT_OF_SCOPE', op || ': refused without its permission')
from (values
  ('set_board_access', jsonb_build_object('board_id', pg_temp.id('board'), 'user_id', pg_temp.id('mia'), 'access', 'view')),
  ('set_board_access', jsonb_build_object('board_id', pg_temp.id('board'), 'team_id', pg_temp.id('team'), 'access', 'view')),
  ('set_chat_level', jsonb_build_object('board_id', pg_temp.id('board'), 'level', 'all')),
  ('update_workspace', jsonb_build_object('workspace_id', pg_temp.id('ws'), 'name', 'x')),
  ('update_member_role', jsonb_build_object('workspace_id', pg_temp.id('ws'), 'user_id', pg_temp.id('mia'), 'role', 'admin')),
  ('delete_team', jsonb_build_object('team_id', pg_temp.id('team'))),
  ('reinstate_team', jsonb_build_object('team_id', pg_temp.id('team'))),
  ('set_team_member_role', jsonb_build_object('team_id', pg_temp.id('team'), 'user_id', pg_temp.id('mia'), 'role', 'admin'))
) t(op, arg);

-- ── and the person still needs the role ─────────────────────────────────
select throws_ok($$select pg_temp.mcp('mia', 'update_workspace', jsonb_build_object('workspace_id', pg_temp.id('ws'), 'name', 'x'))$$,
                 'P0001', 'ORB_FORBIDDEN', 'a member cannot rename the workspace through an agent');
select throws_ok($$select pg_temp.mcp('mia', 'delete_team', jsonb_build_object('team_id', pg_temp.id('team')))$$,
                 'P0001', 'ORB_FORBIDDEN', 'a member cannot delete a team through an agent');

-- ── set_board_access ────────────────────────────────────────────────────
create function pg_temp.access(p jsonb) returns text language sql as $$
  select coalesce(pg_temp.mcp('ada', 'set_board_access', jsonb_build_object('board_id', pg_temp.id('board')) || p)->>'access', 'none')
$$;
create function pg_temp.mia(p_access text) returns jsonb language sql as $$
  select jsonb_build_object('user_id', pg_temp.id('mia'), 'access', p_access)
$$;
create function pg_temp.mia_has() returns text language sql security definer as $$
  select coalesce(public.account_board_access(pg_temp.id('board'), pg_temp.id('mia')), 'none')
$$;
grant execute on function pg_temp.mia_has() to service_role, authenticated;
select is(pg_temp.access(pg_temp.mia('view')) || '/' || pg_temp.mia_has(), 'view/view', 'a person: view');
select is(pg_temp.access(pg_temp.mia('none')) || '/' || pg_temp.mia_has(), 'none/none', 'a person: none takes it away');
select is(pg_temp.access(jsonb_build_object('team_id', pg_temp.id('team'), 'access', 'edit')), 'edit', 'a team: edit');
select throws_ok($$select pg_temp.access(jsonb_build_object('user_id', pg_temp.id('mia')))$$, 'P0001', 'ORB_VALIDATION',
                 'leaving access out is refused, not read as "remove"');
select throws_ok($$select pg_temp.access(pg_temp.mia('view') || jsonb_build_object('team_id', pg_temp.id('team')))$$,
                 'P0001', 'ORB_VALIDATION', 'a person or a team, not both');

-- ── set_chat_level ──────────────────────────────────────────────────────
create function pg_temp.level() returns text language sql as $$
  select pg_temp.mcp('ada', 'get_board', jsonb_build_object('board_id', pg_temp.id('board')))->'board'->>'your_chat_level'
$$;
select is(pg_temp.level(), 'mentions_team', 'get_board says the default level');
select is(pg_temp.mcp('ada', 'set_chat_level', jsonb_build_object('board_id', pg_temp.id('board'), 'level', 'none'))->>'level', 'none', 'set_chat_level answers');
select is(pg_temp.level(), 'none', 'and get_board reads it back');
select throws_ok($$select pg_temp.mcp('mia', 'set_chat_level', jsonb_build_object('board_id', pg_temp.id('board'), 'level', 'all'))$$,
                 'P0001', 'ORB_NOT_FOUND', 'a board you cannot open has no level to set');

-- ── teams ───────────────────────────────────────────────────────────────
create function pg_temp.listed(p jsonb) returns boolean language sql as $$
  select coalesce(bool_or((i->>'id')::uuid = pg_temp.id('team')), false)
  from jsonb_array_elements(pg_temp.mcp('ada', 'list_teams', jsonb_build_object('workspace_id', pg_temp.id('ws'), 'limit', 200) || p)->'items') i
$$;
select throws_ok($$select pg_temp.mcp('ada', 'set_team_member_role', jsonb_build_object('team_id', pg_temp.id('team'), 'user_id', pg_temp.id('mia'), 'role', 'admin'))$$,
                 'P0001', 'ORB_NOT_FOUND', 'a role for someone not on the team is refused, not ignored');
select is(pg_temp.mcp('ada', 'delete_team', jsonb_build_object('team_id', pg_temp.id('team')))->>'deactivated', 'true', 'an empty team is deleted');
select ok(pg_temp.listed('{"deleted":true}') and not pg_temp.listed('{}'), 'it is listed with the deleted ones only');
select is(pg_temp.mcp('ada', 'reinstate_team', jsonb_build_object('team_id', pg_temp.id('team')))->>'reinstated', 'true', 'and comes back');

-- ── workspace settings ──────────────────────────────────────────────────
select pg_temp.mcp('ada', 'update_workspace', jsonb_build_object('workspace_id', pg_temp.id('ws'), 'invite_domains', '["example.com"]'::jsonb)) is not null as set \gset
select is((select i->'invite_domains' from jsonb_array_elements(pg_temp.mcp('ada', 'list_workspaces')->'items') i
           where (i->>'id')::uuid = pg_temp.id('ws')), '["example.com"]'::jsonb, 'an owner reads the domains they can replace');

select * from finish();
rollback;
