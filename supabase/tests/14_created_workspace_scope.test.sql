-- 0100 (card #112, ADR-21): a workspace created through a scoped MCP
-- connection joins that connection's scope with all workspace
-- permissions. The contract (create → list → create_board → invite on
-- ONE connection), the isolation (only the creating connection, only
-- the workspace that call created), the refusals that must not soften
-- (read-only / account-restricted / legacy-scoped connections), the
-- OUT_OF_SCOPE vs FORBIDDEN distinction, and the audit row. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

-- Mia's connections, stored the way the edge function stores them.
-- 'creator' and 'other' are the same user's two DIFFERENT connections
-- with identical grants: only the one whose token id the call carries
-- may gain the workspace.
insert into public.api_tokens (id, user_id, name, token_hash, workspace_scope, allowed_ops, workspace_ops) values
  ('5eed0000-0000-4000-8007-000000000101', '5eed0000-0000-4000-8000-000000000003', 'test: scoped creator', 'testhash0101',
   null, null,
   jsonb_build_object(
     '5eed0000-0000-4000-8001-00000000000a', jsonb_build_array('get_me', 'list_workspaces', 'list_boards'),
     '*', jsonb_build_array('get_me', 'list_workspaces', 'create_workspace'))),
  ('5eed0000-0000-4000-8007-000000000102', '5eed0000-0000-4000-8000-000000000003', 'test: other connection', 'testhash0102',
   null, null,
   jsonb_build_object(
     '5eed0000-0000-4000-8001-00000000000a', jsonb_build_array('get_me', 'list_workspaces', 'list_boards'),
     '*', jsonb_build_array('get_me', 'list_workspaces', 'create_workspace'))),
  ('5eed0000-0000-4000-8007-000000000103', '5eed0000-0000-4000-8000-000000000003', 'test: read-only', 'testhash0103',
   null, null,
   jsonb_build_object(
     '5eed0000-0000-4000-8001-00000000000a', jsonb_build_array('get_me', 'list_workspaces'),
     '*', jsonb_build_array('get_me', 'list_workspaces'))),
  ('5eed0000-0000-4000-8007-000000000104', '5eed0000-0000-4000-8000-000000000003', 'test: legacy scoped', 'testhash0104',
   array['5eed0000-0000-4000-8001-00000000000a'::uuid], null, null),
  ('5eed0000-0000-4000-8007-000000000105', '5eed0000-0000-4000-8000-000000000003', 'test: B board maker', 'testhash0105',
   null, null,
   jsonb_build_object(
     '5eed0000-0000-4000-8001-00000000000b', jsonb_build_array('get_me', 'list_workspaces', 'create_board')));

-- The edge function's call shape, p_token_id included (0100): the token
-- row is re-read per call exactly as the edge function re-reads it, so
-- a scope that grew mid-session is what the next call enforces.
create function pg_temp.mcp(p_tok text, p_op text, p_arg jsonb default '{}') returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(t.user_id, p_op, p_arg,
                         case when t.workspace_ops is not null
                              then array(select key::uuid from jsonb_object_keys(t.workspace_ops) key where key <> '*')
                              else nullif(t.workspace_scope, '{}'::uuid[]) end,
                         t.workspace_ops, t.id)
    into r from public.api_tokens t where t.id = p_tok::uuid;
  -- mcp_exec flips the transaction to the PAT user's role; restore the
  -- runner's so the assertions read as the test session again.
  reset role;
  return r;
end $$;
grant execute on function pg_temp.mcp(text, text, jsonb) to service_role, authenticated;

-- ── the contract: create → list → create_board → invite, one connection
create temp table made on commit drop as
  select pg_temp.mcp('5eed0000-0000-4000-8007-000000000101', 'create_workspace', '{"name":"Agent-built"}') as r;
grant select on made to service_role, authenticated;

select ok((select (r->>'ok')::boolean from made), 'create_workspace succeeds through the scoped connection');
select is((select count(*)::int from public.workspaces w
           join public.workspace_members wm on wm.workspace_id = w.id
           where w.name = 'Agent-built' and wm.user_id = '5eed0000-0000-4000-8000-000000000003' and wm.role = 'owner'),
          1, 'the workspace exists and the user is its owner');
select is((select r->'data'->>'connection_id' from made), '5eed0000-0000-4000-8007-000000000101',
          'the result names the creating connection');
select is((select r->'data'->>'connection_path' from made), '/connection/5eed0000-0000-4000-8007-000000000101',
          'the result links to the connection page where the user can restrict it');
select ok((select r->'data'->>'scope_note' from made) like 'this connection now has full access%',
          'the result says the connection now has full access to the new workspace');

select ok((select r->'data'->>'workspace_id' from made)::uuid = any(
            array(select (i->>'id')::uuid from jsonb_array_elements(pg_temp.mcp('5eed0000-0000-4000-8007-000000000101', 'list_workspaces')->'data'->'items') i)),
          'contract: list_workspaces includes the workspace the same connection just created');

select lives_ok(
  $$select pg_temp.mcp('5eed0000-0000-4000-8007-000000000101', 'create_board',
    jsonb_build_object('workspace_id', (select r->'data'->>'workspace_id' from made), 'name', 'Agent board'))$$,
  'contract: create_board works in the new workspace');
select ok((pg_temp.mcp('5eed0000-0000-4000-8007-000000000101', 'invite_member',
             jsonb_build_object('workspace_id', (select r->'data'->>'workspace_id' from made),
                                'email', 'invitee@example.test'))->'data'->>'invite_path') like '/invite/%',
          'contract: invite_member works in the new workspace');

-- ── the grant itself ─────────────────────────────────────────────────────
select is((select t.workspace_ops->((select r->'data'->>'workspace_id' from made)) from public.api_tokens t
           where t.id = '5eed0000-0000-4000-8007-000000000101'),
          to_jsonb(public.orb_workspace_ops_all()),
          'the creating connection''s new bucket is the full workspace grant');
select is((select t.workspace_ops - (select r->'data'->>'workspace_id' from made) from public.api_tokens t
           where t.id = '5eed0000-0000-4000-8007-000000000101'),
          jsonb_build_object(
            '5eed0000-0000-4000-8001-00000000000a', jsonb_build_array('get_me', 'list_workspaces', 'list_boards'),
            '*', jsonb_build_array('get_me', 'list_workspaces', 'create_workspace')),
          'only the new-workspace bucket is added — every other scope is byte-identical');

-- ── isolation: only the creating connection gains it ─────────────────────
select is((select t.workspace_ops->((select r->'data'->>'workspace_id' from made)) from public.api_tokens t
           where t.id = '5eed0000-0000-4000-8007-000000000102'),
          null::jsonb,
          'another connection of the same user gains nothing');
select throws_ok($$select pg_temp.mcp('5eed0000-0000-4000-8007-000000000102', 'create_board',
                 jsonb_build_object('workspace_id', (select r->'data'->>'workspace_id' from made), 'name', 'nope'))$$,
                 'P0001', 'ORB_OUT_OF_SCOPE',
                 'another connection''s op on the new workspace is refused (outside its scope)');

-- ── connections that may not create still may not ─────────────────────────
select throws_ok($$select pg_temp.mcp('5eed0000-0000-4000-8007-000000000103', 'create_workspace', '{"name":"Refused"}')$$,
                 'P0001', 'ORB_OUT_OF_SCOPE',
                 'a read-only connection is still refused');
select throws_ok($$select pg_temp.mcp('5eed0000-0000-4000-8007-000000000104', 'create_workspace', '{"name":"Refused"}')$$,
                 'P0001', 'ORB_OUT_OF_SCOPE',
                 'a legacy workspace-scoped connection is still refused');
select throws_ok($$select pg_temp.mcp('5eed0000-0000-4000-8007-000000000003', 'create_workspace', '{"name":"Refused"}')$$,
                 'P0001', 'ORB_OUT_OF_SCOPE',
                 'the account-only seed connection (no create_workspace grant) is still refused');
select is((select count(*)::int from public.workspaces where name = 'Refused'), 0,
          'the refused calls created no workspace');
select is((select t.workspace_ops from public.api_tokens t where t.id = '5eed0000-0000-4000-8007-000000000103'),
          jsonb_build_object(
            '5eed0000-0000-4000-8001-00000000000a', jsonb_build_array('get_me', 'list_workspaces'),
            '*', jsonb_build_array('get_me', 'list_workspaces')),
          'the refused connection''s scope is untouched');

-- ── OUT_OF_SCOPE (the connection's boundary) vs FORBIDDEN (the role) ──────
select throws_ok($$select pg_temp.mcp('5eed0000-0000-4000-8007-000000000101', 'create_board',
                 jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000b', 'name', 'nope'))$$,
                 'P0001', 'ORB_OUT_OF_SCOPE',
                 'OUT_OF_SCOPE: a workspace outside the connection''s scope');
select throws_ok($$select pg_temp.mcp('5eed0000-0000-4000-8007-000000000105', 'create_board',
                 jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000b', 'name', 'nope'))$$,
                 'P0001', 'ORB_FORBIDDEN',
                 'FORBIDDEN: in scope and granted, but the role/policy cannot');

-- ── the audit trail ───────────────────────────────────────────────────────
select is((select count(*)::int from public.api_token_events e
           where e.token_id = '5eed0000-0000-4000-8007-000000000101'),
          1, 'exactly one audit row records the creating connection''s scope change');
select is((select e.workspace_id::text from public.api_token_events e
           where e.token_id = '5eed0000-0000-4000-8007-000000000101'),
          (select r->'data'->>'workspace_id' from made),
          'the audit row names the workspace the call created');
select is((select jsonb_build_object('kind', e.kind, 'name', e.detail->>'workspace_name', 'grant', e.detail->>'grant')
           from public.api_token_events e
           where e.token_id = '5eed0000-0000-4000-8007-000000000101'),
          jsonb_build_object('kind', 'workspace_scope_added', 'name', 'Agent-built', 'grant', 'all workspace ops'),
          'the audit row is the scope-change record with the workspace snapshot');
select is((select count(*)::int from public.api_token_events e
           where e.token_id in ('5eed0000-0000-4000-8007-000000000102', '5eed0000-0000-4000-8007-000000000103',
                                '5eed0000-0000-4000-8007-000000000104', '5eed0000-0000-4000-8007-000000000105')),
          0, 'no other connection has a scope-change row');

-- ── the web path (a direct per-op call, no connection) ────────────────────
select is((select count(*)::int from public.api_token_events), 1,
          'no further audit rows before the direct call');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5eed0000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select lives_ok(
  $$select public.mcp_create_workspace('5eed0000-0000-4000-8000-000000000003', '{"name":"Web-built"}', null, null, null)$$,
  'a direct per-op call (the web shape) still creates a workspace');
reset role;
select is((select count(*)::int from public.api_token_events), 1,
          'a direct call with no connection grows no scope and records nothing');

select * from finish();
rollback;
