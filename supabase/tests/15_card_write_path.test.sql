-- 15: the single card/tag write path (card #129, ADR-5 part 1).
--
-- The web server functions and the MCP ops now write through the same
-- per-op functions, so the two paths cannot drift. This suite pins the
-- contract with TWIN cards — one written the way the web app writes
-- (PostgREST: role authenticated under the caller's JWT, no scope),
-- one the way the edge function writes (mcp_exec under service_role) —
-- and proves the replaces are transactional: a fault inside the tag
-- replace rolls the delete back, and a failed create rolls the
-- list_seq allocation back with it. Rolls back.

begin;
create extension if not exists pgtap with schema extensions;

select plan(41);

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
-- the two together (mcp_caller_ok). Faults re-raise AFTER the role is
-- restored, so the rest of the transaction still runs as the base role.
create function pg_temp.web(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  -- A previous mcp_exec in THIS transaction must not bleed agent
  -- provenance into the web call (production never shares a session).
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
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner, board 1 owner)
-- admin:    5eed0000-0000-4000-8000-000000000002 (ws A admin)
-- member:   5eed0000-0000-4000-8000-000000000003 (edit on board 1)
-- backlog:  5eed0000-0000-4000-8004-000000000011 (board 1, list 1)
-- todo:     5eed0000-0000-4000-8004-000000000012 (board 1, list 2)
-- announce: 5eed0000-0000-4000-8004-000000000041 (board 4, list 1 — same
--           workspace, different board)
-- bug/perf: 5eed0000-0000-4000-8006-0000000000a1 / ...a3 (ws A tags)

-- ── twin cards: one per write path ───────────────────────────────────────
create temp table twins on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
               jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid,
                                  'title', 'Contract card',
                                  'client_op', '5eed00ff-0000-4000-8000-000000000c01'::uuid))
     -> 'data' ->> 'card_id')::uuid as web_id,
  (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_card',
               jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid,
                                  'title', 'Contract card'))
     -> 'data' ->> 'card_id')::uuid as mcp_id;

select ok((select web_id from twins) is not null,
          'web: createCard lands through mcp_create_card');
select ok((select mcp_id from twins) is not null,
          'mcp: create_card lands through mcp_exec');
select is((select client_op from public.cards where id = (select web_id from twins)),
          '5eed00ff-0000-4000-8000-000000000c01'::uuid,
          'web: the client_op stamp rides the create (the sync echo retires by it)');
select is((select detail from public.events
            where card_id = (select web_id from twins) and kind = 'created'),
          (select detail from public.events
            where card_id = (select mcp_id from twins) and kind = 'created'),
          'created: the two paths write the identical {title, list} detail');
select is((select count(*)::int from public.events
            where card_id = (select web_id from twins) and agent),
          0, 'web: no event on the web path is agent-stamped');
select is((select count(*)::int from public.events
            where card_id = (select mcp_id from twins) and not agent),
          0, 'mcp: every event on the agent path is agent-stamped');

-- The provisional echo (0012): an update carrying a temp card id plus
-- the op's client_op lands on the durable row (the web drawer sends
-- this while the create's echo is still in flight).
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
             jsonb_build_object('card_id', '00000000-0000-0000-0000-0000000000ff'::uuid,
                                'client_op', '5eed00ff-0000-4000-8000-000000000c01'::uuid,
                                'title', 'Contract card v2')) ->> 'ok',
          'true',
          'web: a provisional id resolves to the durable row by client_op');
select is((select title from public.cards where id = (select web_id from twins)),
          'Contract card v2', 'web: the resolved update renamed the durable card');
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'update_card',
             jsonb_build_object('card_id', (select mcp_id from twins)::text,
                                'title', 'Contract card v2')) ->> 'ok',
          'true', 'mcp: the same rename through the op');

-- The same rich patch on both twins: a description that mentions the
-- member, a priority, a tag replace and an assignee replace.
create temp table web_push on commit drop as
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
         jsonb_build_object(
           'card_id', (select web_id from twins)::text,
           'description', 'Ping [Member](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ') please',
           'priority', 'urgent',
           'tag_ids', jsonb_build_array('5eed0000-0000-4000-8006-0000000000a1'::uuid,
                                        '5eed0000-0000-4000-8006-0000000000a3'::uuid),
           'assignees', jsonb_build_array(public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000002'),
                                          public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003')))) as result;

select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'update_card',
             jsonb_build_object(
               'card_id', (select mcp_id from twins)::text,
               'description', 'Ping [Member](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ') please',
               'priority', 'urgent',
               'tag_ids', jsonb_build_array('5eed0000-0000-4000-8006-0000000000a1'::uuid,
                                            '5eed0000-0000-4000-8006-0000000000a3'::uuid),
               'assignees', jsonb_build_array(public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000002'),
                                          public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003')))) ->> 'ok',
          'true', 'mcp: the same patch through mcp_exec');

select is(jsonb_array_length((select result from web_push) -> 'notifications'), 3,
          'web: the op returns its loud rows (mention + assignments) for the push fan-out');
select is((select coalesce(jsonb_agg(jsonb_build_object('user', user_id, 'kind', kind, 'actor', actor_id, 'body', body)
                                    order by user_id, kind), '[]'::jsonb)
             from pg_temp.notices where card_id = (select web_id from twins)),
          (select coalesce(jsonb_agg(jsonb_build_object('user', user_id, 'kind', kind, 'actor', actor_id, 'body', body)
                                    order by user_id, kind), '[]'::jsonb)
             from pg_temp.notices where card_id = (select mcp_id from twins)),
          'update: the two paths wrote identical notification rows');
select is((select count(*)::int from pg_temp.notices where card_id = (select web_id from twins)), 3,
          'the description mention notified the member; the assignments notified admin + member');
select is((select count(*)::int from pg_temp.notices
            where card_id = (select web_id from twins)
              and user_id = '5eed0000-0000-4000-8000-000000000001'::uuid),
          0, 'the actor never self-notifies');

-- ── move ────────────────────────────────────────────────────────────────
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
             jsonb_build_object('card_id', (select web_id from twins)::text,
                                'list_id', '5eed0000-0000-4000-8004-000000000012'::uuid,
                                'position', 0.5)) ->> 'ok',
          'true', 'web: moveCard lands through mcp_move_card');
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'move_card',
             jsonb_build_object('card_id', (select mcp_id from twins)::text,
                                'list_id', '5eed0000-0000-4000-8004-000000000012'::uuid,
                                'position', 0.5)) ->> 'ok',
          'true', 'mcp: the same move through mcp_exec');
select is((select detail from public.events
            where card_id = (select web_id from twins) and kind = 'moved'),
          (select detail from public.events
            where card_id = (select mcp_id from twins) and kind = 'moved'),
          'moved: identical {from, to} detail on both paths');
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
             jsonb_build_object('card_id', (select web_id from twins)::text,
                                'list_id', '5eed0000-0000-4000-8004-000000000012'::uuid,
                                'position', 0.75)) ->> 'ok',
          'true', 'web: a same-list reorder succeeds');
select is((select count(*)::int from public.events
            where card_id = (select web_id from twins) and kind = 'moved'), 1,
          'a same-list reorder logged nothing (the web writer''s noise filter, kept by the op)');

-- ── resolve / unresolve ──────────────────────────────────────────────────
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_resolve_card',
             jsonb_build_object('card_id', (select web_id from twins)::text)) ->> 'ok',
          'true', 'web: resolveCard lands through mcp_resolve_card');
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'resolve_card',
             jsonb_build_object('card_id', (select mcp_id from twins)::text)) ->> 'ok',
          'true', 'mcp: the same resolve through mcp_exec');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
                   jsonb_build_object('card_id', (select web_id from twins),
                                      'list_id', '5eed0000-0000-4000-8004-000000000011'::uuid,
                                      'position', 1))$q$,
                 'P0001', 'ORB_PRECONDITION',
                 'web: moving a resolved card is refused (unresolve first)');
select is(pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_unresolve_card',
             jsonb_build_object('card_id', (select web_id from twins)::text)) ->> 'ok',
          'true', 'web: unresolveCard lands through mcp_unresolve_card');
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'unresolve_card',
             jsonb_build_object('card_id', (select mcp_id from twins)::text)) ->> 'ok',
          'true', 'mcp: the same unresolve through mcp_exec');

-- The whole trail: identical kinds + details across the two paths.
-- A mention's href names its own card, so it differs between the twins.
select is((select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'detail', detail - 'href') order by id), '[]'::jsonb)
             from public.events where card_id = (select web_id from twins)),
          (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'detail', detail - 'href') order by id), '[]'::jsonb)
             from public.events where card_id = (select mcp_id from twins)),
          'the full trail is identical across the two write paths');

-- ── the move guards (the web writer''s checks, now the op''s) ──────────────
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
                   jsonb_build_object('card_id', (select web_id from twins),
                                      'list_id', '00000000-0000-0000-0000-000000001234'::uuid,
                                      'position', 1))$q$,
                 'P0001', 'ORB_NOT_FOUND',
                 'web: a missing target list reads as not-found');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_move_card',
                   jsonb_build_object('card_id', (select web_id from twins),
                                      'list_id', '5eed0000-0000-4000-8004-000000000041'::uuid,
                                      'position', 1))$q$,
                 'P0001', 'ORB_VALIDATION',
                 'web: a cross-board list is refused');

-- ── fault injection: the create''s list_seq allocation is transactional ───
create temp table seq_before on commit drop as
  select last_pos from public.list_seq
  where list_id = '5eed0000-0000-4000-8004-000000000011'::uuid;

create function public.fault_no_card() returns trigger language plpgsql as $$
begin
  raise exception 'injected: cards insert must fail';
end $$;
create trigger fault_no_card before insert on public.cards
  for each row execute function public.fault_no_card();

select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
                   jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid,
                                      'title', 'Must not exist'))$q$,
                 'P0001', 'injected: cards insert must fail',
                 'a fault inside the create fails the whole op');
select is((select last_pos from public.list_seq
            where list_id = '5eed0000-0000-4000-8004-000000000011'::uuid),
          (select last_pos from seq_before),
          'list_seq: the allocation rolled back with the failed create (no gaps)');

drop trigger fault_no_card on public.cards;
drop function public.fault_no_card();

-- ── fault injection: the tag replace is transactional ────────────────────
-- The old TS writer deleted, then inserted; a failed insert left the
-- card tagless. The op does both in one transaction — the fault must
-- roll the delete (and the whole op) back.
create function public.fault_no_tag() returns trigger language plpgsql as $$
begin
  raise exception 'injected: card_tags insert must fail';
end $$;
create trigger fault_no_tag before insert on public.card_tags
  for each row execute function public.fault_no_tag();

select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
                   jsonb_build_object('card_id', (select web_id from twins),
                                      'title', 'Must not land',
                                      'tag_ids', jsonb_build_array('5eed0000-0000-4000-8006-0000000000a1'::uuid)))$q$,
                 'P0001', 'injected: card_tags insert must fail',
                 'a fault inside the tag replace fails the whole op');
select is(array(select tag_id from public.card_tags
                 where card_id = (select web_id from twins) order by tag_id),
          array['5eed0000-0000-4000-8006-0000000000a1'::uuid,
                '5eed0000-0000-4000-8006-0000000000a3'::uuid],
          'the failed replace rolled back: the card kept its tags');
select is((select title from public.cards where id = (select web_id from twins)),
          'Contract card v2',
          'the failed replace rolled back: the title change never landed');
select is((select count(*)::int from public.events
            where card_id = (select web_id from twins) and kind = 'tags'), 1,
          'no tags event was written for the failed replace');

drop trigger fault_no_tag on public.card_tags;
drop function public.fault_no_tag();

-- ── tags: find-or-create through the same op ─────────────────────────────
create temp table web_tag on commit drop as
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_tag',
         jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                            'name', 'Contract Tag',
                            'description', 'created by the suite')) as result;

select is((select result from web_tag) -> 'data' ->> 'name', 'contract tag',
          'web: findOrCreateTag gets the lowercased name back');
select is((select result from web_tag) -> 'data' ->> 'description', 'created by the suite',
          'web: findOrCreateTag gets the description back');
select is(pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_tag',
             jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                'name', 'Contract Tag',
                                'description', 'must not clobber')) -> 'data' ->> 'tag_id',
          (select result from web_tag) -> 'data' ->> 'tag_id',
          'find-or-create: the same name resolves to the same stable id on both paths');
select is((select description from public.tags
            where id = ((select result from web_tag) -> 'data' ->> 'tag_id')::uuid),
          'created by the suite',
          're-using a tag never clobbers its description');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_tag',
                   jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                      'name', ''))$q$,
                 'P0001', 'ORB_VALIDATION',
                 'web: an empty tag name is refused (the composer''s contract)');
select throws_ok($q$select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_tag',
                   jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid))$q$,
                 'P0001', 'ORB_VALIDATION',
                 'mcp: a missing tag name is refused');

-- ── a missing card reads as not-found (the op''s convention) ─────────────
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
                   jsonb_build_object('card_id', '00000000-0000-0000-0000-000000000099'::uuid,
                                      'title', 'x'))$q$,
                 'P0001', 'ORB_NOT_FOUND',
                 'a missing card reads as not-found');

-- ── the description writer needs the caller's own edit right ────────
create function pg_temp.mention_as(p_caller uuid, p_card uuid) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_caller, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    select public.notify_card_description_mentions(p_card) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;
select throws_ok($q$select pg_temp.mention_as('5eed0000-0000-4000-8000-000000000004'::uuid,
                                              '5eed0000-0000-4000-8005-000000001001'::uuid)$q$,
                 'P0001', 'ORB_NOT_FOUND',
                 'the description writer refuses a caller who cannot edit the card''s board');

select * from finish();
rollback;
