-- 26: access needs a seat; a board's creator never moves (card #340,
-- ADR-0031, replacing ADR-0024's creator handover).
--
-- The rules under test: no seat means no access, whatever grants name the
-- person; leaving clears their grants and seats and returning restores
-- nothing; the board keeps its creator through leaving and account
-- deletion. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(23);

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

-- One statement under the app's role and the user's JWT (the web pattern
-- for statements that are not ops).
create function pg_temp.as(p_user uuid, p_sql text) returns void
language plpgsql as $$
declare
  v_role text := (select role_name from base);
begin
  perform set_config('orbit.agent', '', true);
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
  -- No JWT may leak past the impersonation: the raw maintenance
  -- statements below would otherwise act under the last caller's id.
  perform set_config('request.jwt.claims', '', true);
end $$;

-- One scalar SELECT under the app's role and the user's JWT.
create function pg_temp.val(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r text;
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;

-- member: …-003 (Mia: ws A and ws B member) · viewer: …-004 (Vic, ws A)
-- outsider: …-005 · ws A: …-00a · ws B: …-00b · Platform board …-002
create temp table ids on commit drop as
select '5eed0000-0000-4000-8001-00000000000a'::uuid as ws,
       '5eed0000-0000-4000-8000-000000000004'::uuid as vic,
       '5eed0000-0000-4000-8000-000000000005'::uuid as otto;

-- Otto joined once and was removed; a grant and a group seat that
-- somehow survive give nothing.
select public.join_workspace(ws, otto, 'member') from ids;
select public.end_membership(ws, otto) from ids;
insert into public.board_access (board_id, team_id, access)
select '5eed0000-0000-4000-8003-000000000001'::uuid, public.person_of(ws, otto), 'edit' from ids;
insert into public.team_members (team_id, user_id, role)
select '5eed0000-0000-4000-8002-000000000001'::uuid, otto, 'member' from ids;

select is(pg_temp.val((select otto from ids),
  $$select public.user_board_access('5eed0000-0000-4000-8003-000000000001'::uuid)$$),
  null, 'a grant to your person team gives nothing without the seat');
select is(pg_temp.val((select otto from ids),
  $$select public.user_board_access('5eed0000-0000-4000-8003-000000000002'::uuid)$$),
  null, 'nor does a group grant');
select is(pg_temp.val((select otto from ids), $$select count(*)::text from public.boards$$),
  '0', 'a non-member sees no boards');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000002'::uuid,
  $$select public.user_board_access_for('5eed0000-0000-4000-8003-000000000001'::uuid,
                                        '5eed0000-0000-4000-8000-000000000005'::uuid)$$),
  null, 'the recipient-side check agrees');

-- ── the creator ──────────────────────────────────────────────────────────

insert into public.boards (id, name, workspace_id, created_by)
select '5eed0000-0000-4000-8003-000000000008'::uuid, 'Foundling', ws, vic from ids;
select is(
  (select created_by from public.boards where id = '5eed0000-0000-4000-8003-000000000008'),
  (select public.person_of(ws, vic) from ids), 'the creator is stored as a person team');
select is(pg_temp.val((select vic from ids),
  $$select public.user_board_access('5eed0000-0000-4000-8003-000000000008'::uuid)$$),
  'edit', 'the creator edits');
insert into public.board_access (board_id, team_id, access)
select '5eed0000-0000-4000-8003-000000000008'::uuid, public.person_of(ws, vic), 'view' from ids;
select is(pg_temp.val((select vic from ids),
  $$select public.user_board_access('5eed0000-0000-4000-8003-000000000008'::uuid)$$),
  'view', 'a grant to your person team beats being the creator');
select throws_like(
  $q$select pg_temp.as('5eed0000-0000-4000-8000-000000000001'::uuid,
       $s$update public.boards set created_by =
            public.person_of(workspace_id, '5eed0000-0000-4000-8000-000000000002')
          where id = '5eed0000-0000-4000-8003-000000000008'$s$)$q$,
  'boards.created_by cannot change', 'a workspace owner cannot move the creator');
select throws_like(
  $q$update public.boards set created_by = null
      where id = '5eed0000-0000-4000-8003-000000000008'$q$,
  'boards.created_by cannot change', 'nor can maintenance');

-- ── leaving and returning ────────────────────────────────────────────────

create temp table vic_person on commit drop as
  select public.person_of(ws, vic) as id from ids;
insert into public.team_members (team_id, user_id, role)
select '5eed0000-0000-4000-8002-000000000001'::uuid, vic, 'member' from ids;
select is((pg_temp.web((select vic from ids), 'mcp_leave_workspace',
            jsonb_build_object('workspace_id', (select ws from ids))) ->> 'ok'),
  'true', 'the member leaves through the op');
select is(
  (select created_by from public.boards where id = '5eed0000-0000-4000-8003-000000000008'),
  (select id from vic_person), 'leaving does not move the creator');
select is(
  (select count(*)::int from public.board_access where team_id = (select id from vic_person)),
  0, 'their grants are cleared');
select is(
  (select count(*)::int from public.team_members m
     join public.teams t on t.id = m.team_id
    where t.workspace_id = (select ws from ids) and m.user_id = (select vic from ids)),
  0, 'every seat in the workspace is gone');
select public.join_workspace(ws, vic, 'member') from ids;
select is((select public.person_of(ws, vic) from ids), (select id from vic_person),
  'returning finds the same person team');
select is(pg_temp.val((select vic from ids),
  $$select public.user_board_access('5eed0000-0000-4000-8003-000000000008'::uuid)$$),
  'edit', 'as the creator they edit again, the cleared override stays gone');

-- ── workspace deletion ───────────────────────────────────────────────────

create temp table wrecks on commit drop as
  select ((pg_temp.web((select otto from ids), 'mcp_create_workspace',
            jsonb_build_object('name', 'Wrecks'))) -> 'data' ->> 'workspace_id')::uuid as id;
select is((select role from public.workspace_members
            where workspace_id = (select id from wrecks)),
  'owner', 'creating a workspace seats its owner');
create temp table wrecked on commit drop as
  select ((pg_temp.web((select otto from ids), 'mcp_create_board',
            jsonb_build_object('name', 'Wrecked', 'workspace_id', (select id from wrecks))))
          -> 'data' ->> 'board_id')::uuid as id;
select is((pg_temp.web((select otto from ids), 'mcp_delete_workspace',
            jsonb_build_object('workspace_id', (select id from wrecks))) ->> 'ok'),
  'true', 'the workspace deletes through the op');
select is((select count(*)::int from public.boards where id = (select id from wrecked)), 0,
  'its boards went with it');
select is((select count(*)::int from public.workspace_members
            where workspace_id = (select id from wrecks)), 0, 'and its memberships');

-- ── account deletion keeps the boards ────────────────────────────────────

select lives_ok(
  $$delete from public.profiles where id = '5eed0000-0000-4000-8000-000000000004'$$,
  'the account delete completes');
select is(
  (select created_by from public.boards where id = '5eed0000-0000-4000-8003-000000000008'),
  (select id from vic_person), 'the board stays, still naming its creator');
select is((select count(*)::int from public.board_access where team_id = (select id from vic_person)),
  0, 'their grants went');
select is((select count(*)::int from public.team_members
            where user_id = '5eed0000-0000-4000-8000-000000000004'), 0, 'and their seats');

select * from finish();
rollback;
