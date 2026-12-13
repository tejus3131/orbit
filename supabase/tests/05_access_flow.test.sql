-- The MCP mention-access flow (grant_board_access, request_board_access,
-- resolve_access_request) through mcp_exec, the way the edge function
-- calls it: delegation on/off x workspace admin / plain member with edit.
-- Board: Private (Mia edit by explicit grant; Vic is a workspace member
-- with no access). Card #111 / migration 0090. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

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


create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('owner',   '5eed0000-0000-4000-8000-000000000001'),
  ('admin',   '5eed0000-0000-4000-8000-000000000002'),
  ('member',  '5eed0000-0000-4000-8000-000000000003'),
  ('viewer',  '5eed0000-0000-4000-8000-000000000004'),
  ('private', '5eed0000-0000-4000-8003-000000000003');
grant select on ids to service_role, authenticated;

-- mcp_exec as a legacy (unscoped) token of p_who. It flips the role to
-- authenticated, so restore service_role around every call.
create function pg_temp.mcp(p_who text, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec((select v from ids where k = p_who), p_op, p_arg, null, null, null) into r;
  reset role;
  return r;
end $$;
grant execute on function pg_temp.mcp(text, text, jsonb) to service_role, authenticated;

create function pg_temp.vic_access() returns text language sql as $$
  select ba.access from public.board_person_grants ba
  where ba.board_id = '5eed0000-0000-4000-8003-000000000003' and ba.user_id = '5eed0000-0000-4000-8000-000000000004'
$$;
create function pg_temp.reset_vic(p_delegation boolean) returns void language sql as $$
  delete from public.board_access
   where board_id = '5eed0000-0000-4000-8003-000000000003' and team_id in (select t.id from public.teams t where t.kind = 'person' and t.account_id = '5eed0000-0000-4000-8000-000000000004');
  update public.boards set access_delegation = p_delegation where id = '5eed0000-0000-4000-8003-000000000003';
$$;

-- No function may carry a WHERE-less DELETE: PostgREST sessions load
-- pg-safeupdate, which rejects it (the #111 failure), and psql never does,
-- so only this structural check catches it locally.
select is(
  array(select p.proname::text from pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and p.prosrc ~* 'delete\s+from\s+[a-z_.]+\s*;'
        order by 1),
  '{}'::text[], 'no public function has a DELETE without a WHERE clause');

-- ── grant_board_access: delegation x role ──────────────────────────────
select pg_temp.reset_vic(false);
select throws_like($$select pg_temp.mcp('member', 'grant_board_access', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_ids":["5eed0000-0000-4000-8000-000000000004"]}')$$,
                   'ORB_FORBIDDEN%', 'delegation off, member with edit: grant refused');
select is(pg_temp.vic_access(), null, 'delegation off, member: no grant landed');

select pg_temp.reset_vic(false);
select is(pg_temp.mcp('admin', 'grant_board_access', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_ids":["5eed0000-0000-4000-8000-000000000004"]}')->'data'->'granted_users',
          '1'::jsonb, 'delegation off, admin: grant runs (no safeupdate-style failure)');
select is(pg_temp.vic_access(), 'edit', 'delegation off, admin: Vic has edit');

select pg_temp.reset_vic(true);
select is(pg_temp.mcp('member', 'grant_board_access', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_ids":["5eed0000-0000-4000-8000-000000000004"]}')->'data'->'granted_users',
          '1'::jsonb, 'delegation on, member with edit: grant runs');
select is(pg_temp.vic_access(), 'edit', 'delegation on, member: Vic has edit');
select cmp_ok((select count(*)::int from pg_temp.notices
               where user_id = '5eed0000-0000-4000-8000-000000000004' and kind = 'access_granted'
                 and board_id = '5eed0000-0000-4000-8003-000000000003'), '>=', 1,
              'the grantee is told (access_granted)');

select pg_temp.reset_vic(true);
select is(pg_temp.mcp('admin', 'grant_board_access', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_ids":["5eed0000-0000-4000-8000-000000000004"]}')->'data'->'granted_users',
          '1'::jsonb, 'delegation on, admin: grant runs');

-- Calling twice in one session reuses the scratch tables (the reset path).
select is(pg_temp.mcp('admin', 'grant_board_access', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_ids":["5eed0000-0000-4000-8000-000000000004"]}')->>'ok',
          'true', 'a second grant in the same session clears and reuses the scratch tables');

-- ── request -> resolve ──────────────────────────────────────────────────
select pg_temp.reset_vic(false);
delete from public.notifications n using public.events e where e.id = n.event_id and e.kind = 'access_request';
select is(pg_temp.mcp('member', 'request_board_access', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_ids":["5eed0000-0000-4000-8000-000000000004"],"body":"please"}')->'data'->'asked',
          '2'::jsonb, 'member request: both workspace admins (owner + admin) are asked');
select is(pg_temp.mcp('member', 'request_board_access', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_ids":["5eed0000-0000-4000-8000-000000000004"]}')->'data'->'asked',
          '0'::jsonb, 'a repeat request while one is pending asks nobody (pending check sees other inboxes)');
select is(pg_temp.mcp('admin', 'request_board_access', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_ids":["5eed0000-0000-4000-8000-000000000004"]}')->'data'->'asked',
          '0'::jsonb, 'an admin re-asking for the same pending subject asks nobody either');

select throws_ok($$select pg_temp.mcp('member', 'resolve_access_request', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_id":"5eed0000-0000-4000-8000-000000000004","grant":true}')$$,
                 'P0001', 'ORB_FORBIDDEN', 'a member cannot resolve');

select is(pg_temp.mcp('admin', 'resolve_access_request', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_id":"5eed0000-0000-4000-8000-000000000004","grant":true}')->'data'->'askers_notified',
          '1'::jsonb, 'admin resolves (grant): the asker is notified');
select is(pg_temp.vic_access(), 'edit', 'resolve grant: Vic has edit');
select is((select count(*)::int from pg_temp.notices where kind = 'access_request'
             and board_id = '5eed0000-0000-4000-8003-000000000003' and subject_id = '5eed0000-0000-4000-8000-000000000004'),
          0, 'resolve dismisses the request from every admin''s inbox');
select is((select count(*)::int from pg_temp.notices
           where user_id = '5eed0000-0000-4000-8000-000000000003' and kind = 'access_provided'
             and actor_id = '5eed0000-0000-4000-8000-000000000002'
             and subject_id = '5eed0000-0000-4000-8000-000000000004'), 1, 'the asker gets access_provided from the resolving admin');

-- Deny path, with delegation on (the member could grant, but asks).
select pg_temp.reset_vic(true);
select is(pg_temp.mcp('member', 'request_board_access', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_ids":["5eed0000-0000-4000-8000-000000000004"]}')->'data'->'asked',
          '2'::jsonb, 'delegation on: a member request is sent again once the old one resolved');
select is(pg_temp.mcp('owner', 'resolve_access_request', '{"board_id":"5eed0000-0000-4000-8003-000000000003","user_id":"5eed0000-0000-4000-8000-000000000004","grant":false}')->'data'->'granted',
          'false'::jsonb, 'owner denies');
select is(pg_temp.vic_access(), null, 'deny: no access granted');
select is((select count(*)::int from pg_temp.notices
           where user_id = '5eed0000-0000-4000-8000-000000000003' and kind = 'access_denied'), 1, 'the asker gets access_denied');

select * from finish();
rollback;
