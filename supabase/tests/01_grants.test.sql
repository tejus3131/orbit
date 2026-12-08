-- Grant surface of the MCP functions (L0 rule 8, migrations 0080-0084).
-- Runs against supabase/seed.sql; every file rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

-- Pure predicates that stay callable by anyone: they read only their
-- arguments or the caller's own claims (0084 header).
create temp table predicates (name text primary key) on commit drop;
insert into predicates values
  ('mcp_caller_ok'), ('mcp_scope_ok'), ('mcp_op_ok'), ('mcp_write_error'),
  ('mcp_cursor_key'), ('mcp_cursor_id'), ('mcp_cursor_tstz'), ('mcp_cursor_num'), ('mcp_cursor_int');

-- The per-op functions: every mcp_% except the dispatcher and helpers.
create temp view per_op as
  select p.oid, p.proname, p.prosecdef
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname like 'mcp\_%'
    and p.proname <> 'mcp_exec'
    and p.proname <> 'mcp_dismiss_access_requests'
    and p.proname not in (select name from predicates);

select cmp_ok((select count(*)::int from per_op), '>=', 50, 'the per-op function set is present');

select is(
  array(select p.proname::text from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.proname like 'mcp\_%'
          and p.proname not in (select name from predicates)
          and p.proname <> 'mcp_dismiss_access_requests'
          and (has_function_privilege('anon', p.oid, 'execute')
               or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'))
        order by 1),
  '{}'::text[],
  'no PUBLIC or anon EXECUTE on any non-predicate mcp_% function');

select ok(not has_function_privilege('anon', 'public.mcp_dismiss_access_requests(uuid, uuid, uuid)', 'execute'),
          'anon cannot execute mcp_dismiss_access_requests');

-- mcp_exec trusts p_user_id: service_role only.
select ok(not has_function_privilege('anon', 'public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid)', 'execute'),
          'anon cannot execute mcp_exec');
select ok(not has_function_privilege('authenticated', 'public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid)', 'execute'),
          'authenticated cannot execute mcp_exec');
select ok(not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                      where p.oid = 'public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid)'::regprocedure
                        and a.grantee = 0),
          'PUBLIC holds no grant on mcp_exec');
select ok(has_function_privilege('service_role', 'public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid)', 'execute'),
          'service_role can execute mcp_exec');

select is(array(select proname::text from per_op where not has_function_privilege('authenticated', oid, 'execute') order by 1),
          '{}'::text[], 'every per-op function is executable by authenticated');
select is(array(select proname::text from per_op where not has_function_privilege('service_role', oid, 'execute') order by 1),
          '{}'::text[], 'every per-op function is executable by service_role');
select is(array(select proname::text from per_op where prosecdef order by 1),
          array[
            'mcp_add_team_member',
            'mcp_leave_workspace',
            'mcp_remove_member',
            'mcp_remove_team_member',
            'mcp_resolve_access_request',
            'mcp_retarget_tag_references',
            'mcp_set_board_access',
            'mcp_set_board_team_access',
            'mcp_update_member_role'
          ]::text[],
          'only the notification-writing ops are SECURITY DEFINER (0111: their rows name other people, so they state the caller checks themselves) — plus 0127''s reference retarget (a merge rewrites OTHER members'' chip hrefs, which author-only RLS would refuse; the 0046 dismiss pattern, its own owner/admin guard checked against the caller''s claims)');

-- The caller guard: a per-op call must act as its own JWT subject.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000005","role":"authenticated"}', true);
select throws_ok(
  $$select public.mcp_list_boards('5eed0000-0000-4000-8000-000000000003'::uuid)$$,
  'P0001', 'ORB_FORBIDDEN', 'a per-op call for someone else''s user id is refused');
select lives_ok(
  $$select public.mcp_list_boards('5eed0000-0000-4000-8000-000000000005'::uuid)$$,
  'a per-op call for the JWT subject runs');

reset role;
set local role anon;
select throws_ok(
  $$select public.mcp_list_boards('5eed0000-0000-4000-8000-000000000003'::uuid)$$,
  '42501', null, 'anon cannot call a per-op function');
reset role;

select * from finish();
rollback;
