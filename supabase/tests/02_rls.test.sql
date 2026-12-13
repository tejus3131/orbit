-- RLS matrix over supabase/seed.sql: every public table gets at least
-- one test. Outsider = authenticated, no membership anywhere; member =
-- Mia (A + B); viewer = Vic (A, view-only grants). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(68);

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


-- Seed ids (see supabase/seed.sql).
create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('owner',    '5eed0000-0000-4000-8000-000000000001'),
  ('member',   '5eed0000-0000-4000-8000-000000000003'),
  ('viewer',   '5eed0000-0000-4000-8000-000000000004'),
  ('outsider', '5eed0000-0000-4000-8000-000000000005'),
  ('ws_a',     '5eed0000-0000-4000-8001-00000000000a'),
  ('roadmap',  '5eed0000-0000-4000-8003-000000000001'),
  ('announce', '5eed0000-0000-4000-8003-000000000004'),
  ('ann_list', '5eed0000-0000-4000-8004-000000000041'),
  ('ann_card', '5eed0000-0000-4000-8005-000000004001'),
  ('rm_card',  '5eed0000-0000-4000-8005-000000001001');
grant select on ids to authenticated, anon;

-- Rows a write statement touched (RLS-filtered UPDATEs fail silently).
create function pg_temp.affected(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.affected(text) to authenticated;

create function pg_temp.act_as(p_key text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', (select v from ids where k = p_key), 'role', 'authenticated')::text, true);
$$;

-- Workspace-A-bound rows per table, counted with whatever RLS applies.
-- Ownership is decided by the seed's literal ids, never by a join through
-- another RLS-protected table (that would mask a table whose own RLS is
-- off behind its parent's).
create function pg_temp.a_rows(p_table text) returns int language plpgsql as $$
declare
  n int;
  a_boards constant text := $b$array['5eed0000-0000-4000-8003-000000000001','5eed0000-0000-4000-8003-000000000002',
    '5eed0000-0000-4000-8003-000000000003','5eed0000-0000-4000-8003-000000000004']::uuid[]$b$;
begin
  execute case p_table
    when 'workspaces'         then $q$select count(*) from public.workspaces where id = '5eed0000-0000-4000-8001-00000000000a'$q$
    when 'workspace_members'  then $q$select count(*) from public.workspace_members where workspace_id = '5eed0000-0000-4000-8001-00000000000a'$q$
    when 'workspace_counters' then $q$select count(*) from public.workspace_counters where workspace_id = '5eed0000-0000-4000-8001-00000000000a'$q$
    when 'teams'              then $q$select count(*) from public.teams where workspace_id = '5eed0000-0000-4000-8001-00000000000a'$q$
    when 'team_members'       then $q$select count(*) from public.team_members where team_id = '5eed0000-0000-4000-8002-000000000001'$q$
    when 'tags'               then $q$select count(*) from public.tags where workspace_id = '5eed0000-0000-4000-8001-00000000000a'$q$
    when 'events'             then $q$select count(*) from public.events where workspace_id = '5eed0000-0000-4000-8001-00000000000a'$q$
    when 'notifications'      then $q$select count(*) from pg_temp.notices$q$
    when 'board_messages'     then format('select count(*) from public.messages where card_id is null and board_id = any(%s)', a_boards)
    when 'card_comments'      then format('select count(*) from public.messages where card_id is not null and board_id = any(%s)', a_boards)
    when 'api_tokens'         then $q$select count(*) from public.api_tokens$q$
    when 'boards'             then format('select count(*) from public.boards where id = any(%s)', a_boards)
    else format('select count(*) from public.%I t where %s = any(%s)', p_table,
                case when p_table in ('card_tags', 'card_assignees', 'card_counters', 'card_attachments')
                       -- A-board cards: 8005-00000000[1-4]NNN
                       then $c$('5eed0000-0000-4000-8003-00000000000' || substr(t.card_id::text, 33, 1))::uuid$c$
                     else 't.board_id' end,
                a_boards)
  end into n;
  return n;
end $$;
grant execute on function pg_temp.a_rows(text) to authenticated;

-- ── outsider sees nothing of workspace A ────────────────────────────────
-- Sanity first (as postgres): each of these tables HAS workspace-A rows.
select is(
  array(select t from unnest(array['workspaces','workspace_members','workspace_counters','teams','team_members',
        'tags','events','boards','board_access','board_team_grants','board_revisions','board_messages','lists',
        'cards','card_tags','card_assignees','card_comments','card_counters','notifications','api_tokens']) t
        where pg_temp.a_rows(t) = 0),
  '{}'::text[], 'the seed has workspace-A rows in every table under test');

select pg_temp.act_as('outsider');
set local role authenticated;
select is(pg_temp.a_rows('workspaces'), 0, 'outsider: workspaces');
select is(pg_temp.a_rows('workspace_members'), 0, 'outsider: workspace_members');
select is(pg_temp.a_rows('workspace_counters'), 0, 'outsider: workspace_counters');
select is(pg_temp.a_rows('teams'), 0, 'outsider: teams');
select is(pg_temp.a_rows('team_members'), 0, 'outsider: team_members');
select is(pg_temp.a_rows('tags'), 0, 'outsider: tags');
select is(pg_temp.a_rows('events'), 0, 'outsider: events');
select is(pg_temp.a_rows('boards'), 0, 'outsider: boards');
select is(pg_temp.a_rows('board_access'), 0, 'outsider: board_access');
select is(pg_temp.a_rows('board_team_grants'), 0, 'outsider: team grants');
select is(pg_temp.a_rows('board_revisions'), 0, 'outsider: board_revisions');
select is(pg_temp.a_rows('board_messages'), 0, 'outsider: board_messages');
select is(pg_temp.a_rows('lists'), 0, 'outsider: lists');
select is(pg_temp.a_rows('cards'), 0, 'outsider: cards');
select is(pg_temp.a_rows('card_tags'), 0, 'outsider: card_tags');
select is(pg_temp.a_rows('card_assignees'), 0, 'outsider: card_assignees');
select is(pg_temp.a_rows('card_comments'), 0, 'outsider: card_comments');
select is(pg_temp.a_rows('card_counters'), 0, 'outsider: card_counters');
select is(pg_temp.a_rows('notifications'), 0, 'outsider: notifications (none of their own)');
select is(pg_temp.a_rows('api_tokens'), 0, 'outsider: api_tokens (none of their own)');
select is((select count(*)::int from public.accounts), 1, 'outsider: profiles shows only themself');
select throws_ok(
  $$insert into public.account_deletions (account_id) values ('5eed0000-0000-4000-8000-000000000003')$$,
  '42501', null, 'outsider: the pending-deletion table is definer-only');
select throws_ok(
  $$insert into public.workspace_invites (workspace_id, email) values ('5eed0000-0000-4000-8001-00000000000a', 'x@example.test')$$,
  '42501', null, 'outsider: workspace_invites insert refused');
select throws_ok(
  $$insert into public.mcp_auth_codes (code_hash, user_id, client_id, redirect_uri, code_challenge)
    values ('x', '5eed0000-0000-4000-8000-000000000003', 'c', 'http://localhost', 'x')$$,
  '42501', null, 'outsider: mcp_auth_codes insert for another user refused');
select throws_ok(
  $$insert into public.channel_state (channel_id, team_id, level) values (gen_random_uuid(), gen_random_uuid(), 'all')$$,
  '42501', null, 'outsider: channel_state is written by its functions only');
select throws_ok(
  $$select public.set_chat_level('board', '5eed0000-0000-4000-8003-000000000001', 'all')$$,
  'P0001', null, 'outsider: no level on a conversation they cannot read');
select throws_ok(
  $$insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ('5eed0000-0000-4000-8000-000000000003', 'https://push.example.test/x', 'k', 'a')$$,
  '42501', null, 'outsider: push_subscriptions insert for another user refused');
select throws_ok(
  $$insert into public.status_settings (account_id, presets) values ('5eed0000-0000-4000-8000-000000000003', '[]')$$,
  '42501', null, 'outsider: status_settings insert for another user refused');
reset role;

-- ── member sees what they should ────────────────────────────────────────
select pg_temp.act_as('member');
set local role authenticated;
select is((select count(*)::int from public.boards where workspace_id = (select v from ids where k = 'ws_a')), 4,
          'member: all four A boards (member grant, team grant, explicit, view-only)');
select is((select count(*)::int from public.cards where board_id = (select v from ids where k = 'roadmap')), 200,
          'member: the 200 Roadmap cards');
select is(pg_temp.a_rows('team_members'), 2, 'member: team_members of their team');
select is(pg_temp.a_rows('board_team_grants'), 1, 'member: their team''s board grant');
select is((select count(*)::int from public.workspaces), 2, 'member: both workspaces');
select is((select count(*)::int from public.accounts), 5, 'member: self + peers from both workspaces (not the outsider)');
select is((select status_dnd from public.teams
            where kind = 'person' and account_id = '5eed0000-0000-4000-8000-000000000001'::uuid
            limit 1), false,
          'member: a direct status write to a peer''s person team does nothing (RLS, no policy)');
select is(pg_temp.a_rows('api_tokens'), 3, 'member: their own three tokens');
select is(pg_temp.a_rows('notifications'), 2, 'member: their own notifications');
select is((select count(*)::int from public.channel_state), 0, 'member: channel_state readable, none seeded');
reset role;

-- ── viewer: view-only means view-only ───────────────────────────────────
select pg_temp.act_as('viewer');
set local role authenticated;
select is((select array_agg(name::text order by name) from public.boards), array['Announcements', 'Roadmap'],
          'viewer: only the boards granted to them');
select is(pg_temp.a_rows('board_access'), 2, 'viewer: board_access shows only their own grants');
select is(pg_temp.a_rows('notifications'), 0, 'viewer: nobody else''s notifications');
select is(pg_temp.a_rows('api_tokens'), 0, 'viewer: nobody else''s tokens');
select throws_ok(
  $$insert into public.lists (board_id, name) values ('5eed0000-0000-4000-8003-000000000004', 'nope')$$,
  '42501', null, 'viewer: lists insert on a view-only board refused');
select throws_ok(
  $$insert into public.cards (board_id, list_id, title, created_by)
    values ('5eed0000-0000-4000-8003-000000000004', '5eed0000-0000-4000-8004-000000000041', 'nope', '5eed0000-0000-4000-8000-000000000004')$$,
  '42501', null, 'viewer: cards insert on a view-only board refused');
select is(pg_temp.affected($$update public.cards set title = 'hijacked' where id = '5eed0000-0000-4000-8005-000000004001'$$), 0, 'viewer: cards update on a view-only board touches nothing');
select throws_ok(
  $$insert into public.card_tags (card_id, tag_id) values ('5eed0000-0000-4000-8005-000000004001', '5eed0000-0000-4000-8006-0000000000a1')$$,
  '42501', null, 'viewer: card_tags insert on a view-only board refused');
select throws_ok(
  $$insert into public.card_assignees (card_id, team_id) values ('5eed0000-0000-4000-8005-000000004001', public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004'))$$,
  '42501', null, 'viewer: card_assignees insert on a view-only board refused');
select throws_ok(
  $$select public.post_message(public.channel_of('board', '5eed0000-0000-4000-8003-000000000004'), 'nope')$$,
  'P0001', null, 'viewer: board chat on a view-only board refused');
select lives_ok(
  $$select public.post_message(public.channel_of('card', '5eed0000-0000-4000-8005-000000004001'), 'viewers may comment')$$,
  'viewer: card comments stay open on a view-only board');
select is(pg_temp.affected($$update public.tags set name = 'hijacked' where workspace_id = '5eed0000-0000-4000-8001-00000000000a'$$), 0, 'viewer (plain member): tags update is admin-only');
select is(pg_temp.affected($$update public.workspaces set name = 'hijacked'$$), 0,
          'viewer (plain member): workspaces update is admin-only');
reset role;

-- ── anon sees nothing ───────────────────────────────────────────────────
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select is((select count(*)::int from public.cards) + (select count(*)::int from public.boards)
          + (select count(*)::int from public.accounts), 0, 'anon: no cards, boards or profiles');
select is((select count(*)::int from pg_temp.notices), 0, 'anon: no notifications');
select is((select count(*)::int from public.card_assignees), 0, 'anon: no card_assignees');
select is((select count(*)::int from public.push_subscriptions), 0, 'anon: no push_subscriptions');
select throws_ok(
  $$select public.notify((select jsonb_agg(to_jsonb(x)) from (
values ('5eed0000-0000-4000-8000-000000000003', 'invite', 'spoof')
) as x(user_id, kind, body)))$$,
  '42501', null, 'anon: board-less notification insert refused');
select throws_ok($$select count(*) from public.board_seq$$, '42501', null, 'anon: board_seq refused');
select throws_ok($$select count(*) from public.list_seq$$, '42501', null, 'anon: list_seq refused');
select is((select count(*)::int from public.messages) + (select count(*)::int from public.channels), 0, 'anon: no channels or messages');
reset role;

-- ── allocators still work for the API roles (SECURITY DEFINER) ─────────
select pg_temp.act_as('member');
set local role authenticated;
select throws_ok($$select count(*) from public.list_seq$$, '42501', null, 'member: list_seq not readable directly');
select cmp_ok(public.allocate_card_position('5eed0000-0000-4000-8004-000000000041')
                + public.allocate_list_position('5eed0000-0000-4000-8003-000000000001'),
              '>', 0::float8, 'member: the allocators still run through RLS-closed counters');
reset role;

-- ── push endpoints follow the browser's current account (0087) ─────────
select pg_temp.act_as('member');
set local role authenticated;
select lives_ok($$select public.save_push_subscription('https://push.example.test/shared', 'k', 'a')$$,
                'member: registers a push endpoint through the RPC');
reset role;
select pg_temp.act_as('outsider');
set local role authenticated;
select lives_ok($$select public.save_push_subscription('https://push.example.test/shared', 'k2', 'a2')$$,
                'outsider: claiming an endpoint another account registered runs');
reset role;
select is((select user_id from public.push_subscriptions where endpoint = 'https://push.example.test/shared'),
          (select v from ids where k = 'outsider'), 'the endpoint now belongs to the account that claimed it last');

-- ── RLS switched on everywhere ──────────────────────────────────────────
select is(
  array(select c.relname::text from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity
        order by 1),
  '{}'::text[], 'every public table has RLS enabled');

select is(
  array(select c.relname::text from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity
          and c.relname in ('notifications', 'push_subscriptions', 'card_assignees')
        order by 1),
  '{}'::text[], 'notifications, push_subscriptions and card_assignees have RLS enabled');

select is(
  array(select c.relname::text from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
          and (not c.relrowsecurity
               or has_table_privilege('anon', c.oid, 'select, insert, update, delete')
               or has_table_privilege('authenticated', c.oid, 'select, insert, update, delete'))
          and c.relname in ('board_seq', 'list_seq')
        order by 1),
  '{}'::text[], 'allocator tables are closed to the API roles');

select * from finish();
rollback;
