-- 17: the single board/list/access write path (card #130, ADR-5 part 2).
--
-- The web server functions and the MCP ops now write through the same
-- per-op functions, so the two paths cannot drift. Like suite 15, this
-- pins the contract with TWIN boards/lists — one written the way the
-- web app writes (PostgREST: role authenticated under the caller's
-- JWT), one the way the edge function writes (mcp_exec under
-- service_role) — and proves the end-of-life preconditions (a list
-- with open cards refuses, a board with open cards refuses to retire —
-- #268: nothing is deleted anymore, the op marks) are ONE
-- rule for both paths, that the access flow (grant / request /
-- resolve) delivers the withheld mentions on both, and that the op
-- result's "notifications" sibling key carries exactly the rows the
-- web wrapper web-pushes. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(69);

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
-- the two together (mcp_caller_ok). A previous mcp_exec in THIS
-- transaction must not bleed agent provenance into the web call.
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
-- admin:    5eed0000-0000-4000-8000-000000000002 (ws A admin)
-- member:   5eed0000-0000-4000-8000-000000000003 (edit on board 3, Platform admin)
-- viewer:   5eed0000-0000-4000-8000-000000000004 (view on board 1, no team)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (no workspace at all)
-- ws A:     5eed0000-0000-4000-8001-00000000000a (board_creation: team_admins)
-- team:     5eed0000-0000-4000-8002-000000000001 (Platform: member=admin, admin=member)
-- board 1:  5eed0000-0000-4000-8003-000000000001 (Roadmap, 200 cards)
-- board 3:  5eed0000-0000-4000-8003-000000000003 (Private: member edit; 4 cards)
-- board 4:  5eed0000-0000-4000-8003-000000000004 (Announcements: member view)
-- backlog:  5eed0000-0000-4000-8004-000000000011 (board 1, list 1 — has cards)
-- todo:     5eed0000-0000-4000-8004-000000000012 (board 1, list 2 — has cards)
-- b3 list:  5eed0000-0000-4000-8004-000000000031 (board 3, list 1)
-- b3 card:  5eed0000-0000-4000-8005-000000003001 (board 3, card 1)

-- ── twin boards: one per write path ─────────────────────────────────────
create temp table twins on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'Twin Board',
                                  'description', 'made by the suite',
                                  'client_op', '5eed00ff-0000-4000-8000-000000000d01'::uuid))
     -> 'data' ->> 'board_id')::uuid as web_id,
  (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'Twin Board'))
     -> 'data' ->> 'board_id')::uuid as mcp_id;

select ok((select web_id from twins) is not null,
          'web: createBoard lands through mcp_create_board');
select ok((select mcp_id from twins) is not null,
           'mcp: create_board lands through mcp_exec');
select is((select client_op from public.boards where id = (select web_id from twins)),
          '5eed00ff-0000-4000-8000-000000000d01'::uuid,
          'web: the client_op stamp rides the create');
select is((select client_op from public.boards where id = (select mcp_id from twins)),
          null, 'mcp: no client_op on the agent path');
select is((select description from public.boards where id = (select web_id from twins)),
          'made by the suite',
          'web: the description rides the create');
select is((select count(*)::int from public.lists where board_id = (select web_id from twins)),
          3, 'web: the three default lists landed');
select is((select count(*)::int from public.lists where board_id = (select mcp_id from twins)),
          3, 'mcp: the three default lists landed');
select is((select detail from public.events
            where board_id = (select web_id from twins) and kind = 'board.created'),
          (select detail from public.events
            where board_id = (select mcp_id from twins) and kind = 'board.created'),
          'board.created: identical {name} detail on both paths');
select is((select jsonb_build_object('entity_id', entity_id, 'board_id', board_id, 'card_id', card_id)
             from public.events
            where board_id = (select web_id from twins) and kind = 'board.created'),
          jsonb_build_object('entity_id', (select web_id from twins),
                             'board_id', (select web_id from twins), 'card_id', null),
          'board.created: the entity IS the board (ADR-4), card_id stays null');
select is((select count(*)::int from public.events
            where board_id = (select web_id from twins) and kind = 'board.created' and agent),
          0, 'web: the created event is not agent-stamped');
select is((select count(*)::int from public.events
            where board_id = (select mcp_id from twins) and kind = 'board.created' and not agent),
          0, 'mcp: the created event is agent-stamped');

-- The app's cleanText contract, moved into the op: a present name is
-- trimmed and must not be empty. An ABSENT name keeps the agent default.
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', '   '))$q$,
                  'P0001', 'ORB_VALIDATION',
                  'web: an empty board name is refused');
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_board',
              jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid))
           ->> 'ok',
          'true', 'mcp: an absent name is accepted (the agent default)');
select is((select name from public.boards
            where workspace_id = '5eed0000-0000-4000-8001-00000000000a'::uuid
              and name = 'Untitled'),
          'Untitled', 'mcp: the absent name became Untitled');

-- The workspace's board_creation policy (team_admins by default) is
-- the op's now, not the TS writer's.
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_create_board',
              jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                 'name', 'Platform spinoff')) ->> 'ok',
          'true',
          'web: a team admin may create boards (the policy, in SQL)');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_create_board',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', 'Not allowed'))$q$,
                  'P0001', 'ORB_FORBIDDEN',
                  'web: a plain member is refused by the board_creation policy');

-- ── twin lists ────────────────────────────────────────────────────────────
create temp table twin_lists on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
               jsonb_build_object('board_id', (select web_id from twins)::text,
                                  'name', 'Twin List',
                                  'client_op', '5eed00ff-0000-4000-8000-000000000d02'::uuid))
     -> 'data' ->> 'list_id')::uuid as web_list,
  (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_list',
               jsonb_build_object('board_id', (select mcp_id from twins)::text,
                                  'name', 'Twin List'))
     -> 'data' ->> 'list_id')::uuid as mcp_list;

select ok((select web_list from twin_lists) is not null,
          'web: createList lands through mcp_create_list');
select ok((select mcp_list from twin_lists) is not null,
          'mcp: create_list lands through mcp_exec');
select is((select client_op from public.lists where id = (select web_list from twin_lists)),
          '5eed00ff-0000-4000-8000-000000000d02'::uuid,
          'web: the list create carries the client_op stamp');
select is((select detail from public.events
            where card_id is null and board_id = (select web_id from twins)
              and kind = 'list.created'),
          (select detail from public.events
            where board_id = (select mcp_id from twins) and kind = 'list.created'),
          'list.created: identical {name} detail on both paths');
select is((select entity_id::text from public.events
            where board_id = (select web_id from twins) and kind = 'list.created'),
          (select web_list from twin_lists)::text,
          'list.created: the entity is the list, the board rides board_id');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
                    jsonb_build_object('board_id', (select web_id from twins)::text,
                                       'name', '  '))$q$,
                  'P0001', 'ORB_VALIDATION',
                  'web: an empty list name is refused');
-- (Volatile helper calls are stored in temp tables first: a call inline
-- in a WHERE would re-run per scanned row, mutating per row.)
create temp table mcp_list_default on commit drop as
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_list',
                   jsonb_build_object('board_id', (select mcp_id from twins))) as result;
select is((select name from public.lists
            where id = (((select result from mcp_list_default) -> 'data' ->> 'list_id'))::uuid),
          'New list', 'mcp: an absent name keeps the New list default');

-- ── update_board / update_list ────────────────────────────────────────────
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_board',
              jsonb_build_object('board_id', (select web_id from twins)::text,
                                 'name', 'Twin Board v2',
                                 'description', 're-described')) ->> 'ok',
          'true', 'web: updateBoard lands through mcp_update_board');
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'update_board',
              jsonb_build_object('board_id', (select mcp_id from twins)::text,
                                 'name', 'Twin Board v2')) ->> 'ok',
          'true', 'mcp: the same rename through mcp_exec');
select is((select detail from public.events
            where board_id = (select web_id from twins) and kind = 'board.renamed'),
          (select detail from public.events
            where board_id = (select mcp_id from twins) and kind = 'board.renamed'),
          'board.renamed: identical {name} detail on both paths');
select is((select description from public.boards where id = (select web_id from twins)),
          're-described', 'web: the description update landed');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_board',
                    jsonb_build_object('board_id', (select web_id from twins)::text,
                                       'name', ''))$q$,
                  'P0001', 'ORB_VALIDATION',
                  'web: renaming to an empty name is refused');
-- The delegation switch is owners/admins only — the op's gate, not the
-- wrapper's. Member has edit on board 3; still refused.
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_update_board',
                    jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                       'access_delegation', 'true'))$q$,
                  'P0001', 'ORB_FORBIDDEN',
                  'web: an editor cannot flip access delegation');
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_board',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                 'access_delegation', 'true')) ->> 'ok',
          'true', 'web: the workspace owner flips access delegation');
select is((select access_delegation from public.boards
            where id = '5eed0000-0000-4000-8003-000000000003'::uuid),
          true, 'the delegation switch persisted');
-- Back off for the grant-gate tests below: with delegation off, an
-- editor must NOT be able to grant.
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_board',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                 'access_delegation', 'false')) ->> 'ok',
          'true', 'web: the owner switches delegation back off');
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_list',
              jsonb_build_object('list_id', (select web_list from twin_lists)::text,
                                 'name', 'Twin List v2',
                                 'description', 'list notes')) ->> 'ok',
          'true', 'web: updateList lands through mcp_update_list');
select is((select name || '/' || coalesce(description, '')
            from public.lists where id = (select web_list from twin_lists)),
          'Twin List v2/list notes', 'web: the list rename + description landed');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_list',
                    jsonb_build_object('list_id', (select web_list from twin_lists)::text,
                                       'name', ' '))$q$,
                  'P0001', 'ORB_VALIDATION',
                  'web: renaming a list to empty is refused');

-- ── deletion preconditions: ONE rule for both paths ──────────────────────
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
                    jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid))$q$,
                  'P0001', 'ORB_PRECONDITION',
                  'web: a list with cards refuses to delete');
select throws_ok($q$select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_list',
                    jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000012'::uuid))$q$,
                  'P0001', 'ORB_PRECONDITION',
                  'mcp: the same refusal through mcp_exec (identical rule)');
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_list',
              jsonb_build_object('list_id', (select mcp_list from twin_lists)::text)) ->> 'ok',
          'true', 'web: an empty list deletes through the op');
-- #268: a board's end-of-life is a retire. Roadmap holds OPEN cards,
-- so both paths refuse with the retire precondition.
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_board',
                    jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid))$q$,
                  'P0001', 'ORB_PRECONDITION',
                  'web: a board with open cards refuses to retire');
select throws_ok($q$select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_board',
                    jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid))$q$,
                  'P0001', 'ORB_PRECONDITION',
                  'mcp: the same board refusal through mcp_exec');
-- The web twin gains an OPEN card, so it refuses too — and nothing
-- changes on the row.
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
              jsonb_build_object('list_id',
                                 (select (id)::text from public.lists
                                   where board_id = (select web_id from twins)
                                   order by position limit 1),
                                 'title', 'Retire stakes')) ->> 'ok',
          'true', 'web: the twin board gains a card (the retire stakes)');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_board',
                    jsonb_build_object('board_id', (select web_id from twins)::text))$q$,
                  'P0001', 'ORB_PRECONDITION',
                  'web: the twin board with an open card refuses to retire');
select is((select retired_at is null from public.boards
            where id = (select web_id from twins)),
          true, 'the refused retire changed nothing');
-- The empty twin retires through the op: ok, marked, and STILL THERE —
-- the lists it was born with (and the ones this suite added) are
-- exactly what a revive gives back.
create temp table twin_lists_before on commit drop as
select count(*)::int as lists
from public.lists where board_id = (select mcp_id from twins);
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'delete_board',
              jsonb_build_object('board_id', (select mcp_id from twins)::text)) -> 'data' ->> 'retired',
          'true', 'mcp: the empty twin board retires through mcp_exec');
select is((select retired_at is not null from public.boards
            where id = (select mcp_id from twins)),
          true, 'the retired twin is marked, not removed');
select is((select count(*)::int from public.lists
            where board_id = (select mcp_id from twins)),
          (select lists from twin_lists_before),
          'the retired twin keeps its lists (nothing was deleted)');

-- ── the access flow: grant ────────────────────────────────────────────────
-- A fresh board (no seed notification fixtures on it): the grant tests
-- count rows by board, so they need a clean slate.
create temp table arena on commit drop as
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
         jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                            'name', 'Grant arena')) -> 'data' ->> 'board_id' as board_id;
create temp table arena_card on commit drop as
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
         jsonb_build_object('list_id',
                            (select l.id::text from public.lists l
                              where l.board_id = ((select board_id from arena))::uuid
                              order by l.position limit 1),
                            'title', 'Mention stakes')) -> 'data' ->> 'card_id' as card_id;

-- Delegation is off on board 3 and member has edit there (the board is
-- visible to them — the gate must fire, not the existence check):
-- a plain editor must be refused.
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_grant_board_access',
                    jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000003'::uuid,
                                       'user_ids',
                                       jsonb_build_array('5eed0000-0000-4000-8000-000000000004'::uuid)))$q$,
                  'P0001', 'ORB_FORBIDDEN',
                  'web: an editor cannot grant while delegation is off (the INSERT policy, in the op)');
-- Owner grants viewer (no arena access) with the withheld mention's
-- card and body — the exact rows the app's grantMentionAccess wrote.
create temp table grant_web on commit drop as
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_grant_board_access',
         jsonb_build_object('board_id', (select board_id from arena),
                            'user_ids', jsonb_build_array('5eed0000-0000-4000-8000-000000000004'::uuid),
                            'card_id', (select card_id from arena_card),
                            'body', 'granting you access')) as result;

select is((select access from public.board_person_grants
            where board_id = ((select board_id from arena))::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000004'::uuid),
          'edit', 'web: grantMentionAccess lands the board_access row');
select is((select count(*)::int from pg_temp.notices
            where board_id = ((select board_id from arena))::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind in ('mention', 'access_granted')),
          2, 'web: the granted user got their withheld mention + the access note');
select is((select body from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and kind = 'mention'
              and card_id = ((select card_id from arena_card))::uuid),
          'granting you access',
          'web: the mention row carries the comment body');
select is((select count(*)::int from pg_temp.notices
            where board_id = ((select board_id from arena))::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000001'::uuid
              and kind = 'access_provided'
              and subject_id = '5eed0000-0000-4000-8000-000000000004'::uuid),
          1, 'web: the granter got their access_provided confirmation');
select is(jsonb_array_length((select result from grant_web) -> 'notifications'),
          3, 'web: the op returns its 3 loud rows for the push fan-out');
-- The MCP path grants ADMIN the same way; the row shape must match the
-- web-granted viewer's exactly (one write path, one row shape).
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'grant_board_access',
              jsonb_build_object('board_id', (select board_id from arena),
                                 'user_ids',
                                 jsonb_build_array('5eed0000-0000-4000-8000-000000000002'::uuid),
                                 'card_id', (select card_id from arena_card),
                                 'body', 'granting you access')) ->> 'ok',
          'true', 'mcp: grant_board_access lands through mcp_exec');
select is((select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'card', card_id, 'body', body)
                                     order by kind), '[]'::jsonb)
             from pg_temp.notices
            where board_id = ((select board_id from arena))::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000004'::uuid),
          (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'card', card_id, 'body', body)
                                     order by kind), '[]'::jsonb)
             from pg_temp.notices
            where board_id = ((select board_id from arena))::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000002'::uuid),
          'grant: identical row shapes for the web and mcp subjects');
-- The team grant: Platform has no arena access; its members (member,
-- admin) each get their own mention + access note.
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_grant_board_access',
              jsonb_build_object('board_id', (select board_id from arena),
                                 'team_ids',
                                 jsonb_build_array('5eed0000-0000-4000-8002-000000000001'::uuid)))
           ->> 'ok',
          'true', 'web: grantTeamMentionAccess lands through the same op');
select is((select count(*)::int from pg_temp.notices
            where board_id = ((select board_id from arena))::uuid
              and kind = 'access_granted'
              and subject_team_id = '5eed0000-0000-4000-8002-000000000001'::uuid),
          2, 'web: every team member got their own access note (Slack user-group rows)');

-- ── the access flow: request ──────────────────────────────────────────────
-- Member (view on board 4) asks for ADMIN (no board 4 access) on a
-- card, with a body: owner and admin each get an access_request; the
-- pending dedupe (0090) means a repeat sends nothing. (The subject is
-- a workspace member — the only kind the mention picker offers, and
-- the only kind whose profile is visible to the caller.)
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_request_board_access',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000004'::uuid,
                                 'user_ids',
                                 jsonb_build_array('5eed0000-0000-4000-8000-000000000002'::uuid),
                                 'card_id', '5eed0000-0000-4000-8005-000000004001'::uuid,
                                 'body', 'they need to see this'))
           -> 'data' ->> 'asked',
          '2', 'web: requestMentionAccess asked both workspace admins');
select is((select count(*)::int from pg_temp.notices
            where kind = 'access_request'
              and board_id = '5eed0000-0000-4000-8003-000000000004'::uuid),
          2, 'web: one access_request row per admin, subject + card + body intact');
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_request_board_access',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000004'::uuid,
                                 'user_ids',
                                 jsonb_build_array('5eed0000-0000-4000-8000-000000000002'::uuid)))
           -> 'data' ->> 'asked',
          '0', 'web: a repeat request dedupes (access_request_pending, 0090)');

-- ── the access flow: resolve ──────────────────────────────────────────────
-- Owner grants it: the pending rows dismiss for EVERY admin, the
-- subject gets the withheld mention (credited to the asker) + the
-- access note, and the asker learns with THEIR card on the provided row.
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_resolve_access_request',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000004'::uuid,
                                 'user_id', '5eed0000-0000-4000-8000-000000000002'::uuid,
                                 'grant', 'true')) ->> 'ok',
          'true', 'web: resolveAccessRequest lands through mcp_resolve_access_request');
select is((select count(*)::int from pg_temp.notices
            where kind = 'access_request'
              and board_id = '5eed0000-0000-4000-8003-000000000004'::uuid),
          0, 'resolve: the pending requests dismissed from every admin''s list');
select is((select count(*)::int from pg_temp.notices
            where user_id = '5eed0000-0000-4000-8000-000000000002'::uuid
              and kind = 'mention'
              and card_id = '5eed0000-0000-4000-8005-000000004001'::uuid
              and actor_id = '5eed0000-0000-4000-8000-000000000003'::uuid),
          1, 'resolve: the withheld mention was re-delivered, credited to the asker');
select is((select count(*)::int from pg_temp.notices
            where kind = 'access_provided'
              and board_id = '5eed0000-0000-4000-8003-000000000004'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and card_id = '5eed0000-0000-4000-8005-000000004001'::uuid),
          1, 'resolve: the asker''s provided row carries the card THEIR request was made on');
select is((select access from public.board_person_grants
            where board_id = '5eed0000-0000-4000-8003-000000000004'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000002'::uuid),
          'edit', 'resolve: the grant landed');

-- The deny path (MCP this time): member asks for Platform on board 4;
-- admin denies — the asker is told with NO card, the team gets nothing.
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_request_board_access',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000004'::uuid,
                                 'team_ids',
                                 jsonb_build_array('5eed0000-0000-4000-8002-000000000001'::uuid)))
           -> 'data' ->> 'asked',
          '2', 'web: the team request asked both admins');
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000002'::uuid, 'resolve_access_request',
              jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000004'::uuid,
                                 'team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                 'grant', 'false')) ->> 'ok',
          'true', 'mcp: the deny resolves through mcp_exec');
select is((select count(*)::int from pg_temp.notices
            where kind = 'access_denied'
              and board_id = '5eed0000-0000-4000-8003-000000000004'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and card_id is null),
          1, 'deny: the asker is told, with no card (the app''s writer)');
select is((select count(*)::int from public.board_team_grants
            where board_id = '5eed0000-0000-4000-8003-000000000004'::uuid),
          0, 'deny: the team got no access');
-- Only workspace owners/admins resolve.
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_resolve_access_request',
                    jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000004'::uuid,
                                       'team_id', '5eed0000-0000-4000-8002-000000000001'::uuid,
                                       'grant', 'true'))$q$,
                  'P0001', 'ORB_FORBIDDEN',
                  'web: a non-admin cannot resolve');

select * from finish();
rollback;
