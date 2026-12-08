-- 0131: rt v2 — board broadcast triggers b: join tables and counters
-- (card #285, PR b: card_tags, card_assignees, card_counters,
-- board_revisions, board_access, board_team_access, tags, team_members.
-- ADR-0030 payload table + D2. Suite 38 is the template.)
--
-- Per table × op: exactly ONE event, on the right topic
-- (board:<id>:<version> / workspace:<id>:<version>, the 0128 coalesce-1
-- read), with the EXACT key set of the envelope — jsonb_object_keys
-- compared to a pinned list, so a new column cannot leak silently (A2).
-- The access notices are exactly {entity, id, op} — no row, no rev (D2's
-- five-table spec; the key set PR a pinned for the boards notice). The
-- workspace rows (tags, team_members) carry D3's rev — the workspace
-- revision counter (0132) replaced the "no rev" pin this suite held
-- while D3 was unbuilt. A failed
-- send never fails the write (A3, the suite 38 invoker-flip guard, now
-- over all four new trigger functions). Rev equals board_revisions for
-- the board-topic row entities. Writes through the web server-function
-- shape and through MCP (mcp_exec) both emit. Cascade deletes do not
-- raise; a dead scope is skipped, never raised at (the 0032/0130
-- pattern).
--
-- Counting notes: the envelope id of a board-scoped notice IS the board
-- id, so a board's create notice and its access notices share one id —
-- every count filters the entity too (pg_temp.msgs). And 0129 bumps a
-- topic's version when an access grant is removed or reduced, so the
-- access section (§5) uses its own scratch board and counts over ALL
-- versions of the topic (pg_temp.msgs_any) wherever a bump intervenes.
--
-- Fixtures are supabase/seed.sql's: Olivia (…001) owns ws A (…00a);
-- Mia (…003) is a member; Otto (…005) is an outsider. Scratch boards,
-- teams, tags and workspaces are created in-transaction (rolled back),
-- so every message count on their topics is ours alone — except ws A's
-- workspace topic, which carries seeded traffic too, so workspace-topic
-- counts always filter by the fixture's id.
begin;
create extension if not exists pgtap with schema extensions;

select plan(65);

-- Chat and comments as two lists, to keep the assertions readable.
create temp view board_messages with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is null;
create temp view card_comments with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is not null;
grant select, update, delete on board_messages, card_comments to anon, authenticated;

-- ── the probes ────────────────────────────────────────────────────────
-- The session's base role, restored after every impersonated call.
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

-- The scope's current version, with 0128's coalesce semantics.
create function pg_temp.ver(p_scope text, p_scope_id uuid)
returns bigint language sql as $$
  select coalesce((select version from public.realtime_topic_versions
    where scope = p_scope and scope_id = p_scope_id), 1)
$$;

create function pg_temp.topic(p_scope text, p_id uuid)
returns text language sql as $$
  select p_scope || ':' || p_id || ':' || pg_temp.ver(p_scope, p_id)
$$;

-- Messages on a topic carrying one event and (optionally) one id and
-- (optionally) one entity. The entity filter matters: an access notice's
-- id is the board id, which the boards notice shares.
create function pg_temp.msgs(p_topic text, p_event text, p_id uuid default null,
                             p_entity text default null)
returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic = p_topic and event = p_event
    and (p_id is null or payload->>'id' = p_id::text)
    and (p_entity is null or payload->>'entity' = p_entity)
$$;

-- The same count over EVERY version of a scope's topic (0129 bumps the
-- version on a removal/reduction; the events stay on the version that
-- was live when they fired).
create function pg_temp.msgs_any(p_scope text, p_id uuid, p_event text, p_entity text)
returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic like p_scope || ':' || p_id::text || ':%' and event = p_event
    and payload->>'entity' = p_entity and payload->>'id' = p_id::text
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

-- The latest message's payload on a topic for one event/id/entity. NOTE:
-- realtime.messages.id is a random uuid — inserted_at is the only
-- insertion order there is.
create function pg_temp.last_payload(p_topic text, p_event text, p_id uuid default null,
                                     p_entity text default null)
returns jsonb language sql as $$
  select payload from realtime.messages
  where topic = p_topic and event = p_event
    and (p_id is null or payload->>'id' = p_id::text)
    and (p_entity is null or payload->>'entity' = p_entity)
  order by inserted_at desc limit 1
$$;

-- The same, over EVERY version of the scope's topic (a 0129 bump moves
-- the live topic between the event and the assert).
create function pg_temp.last_payload_any(p_scope text, p_id uuid, p_event text, p_entity text)
returns jsonb language sql as $$
  select payload from realtime.messages
  where topic like p_scope || ':' || p_id::text || ':%' and event = p_event
    and payload->>'entity' = p_entity and payload->>'id' = p_id::text
  order by inserted_at desc limit 1
$$;

-- The board_revisions cursor.
create function pg_temp.rev(p_board uuid)
returns bigint language sql as $$
  select revision from public.board_revisions where board_id = p_board
$$;

-- The pinned key sets (ADR-0030's table, read from the live schema).
create function pg_temp.join_envelope_keys() returns text[] language sql as $$
  select array['entity','id','op','rev','row']
$$;
create function pg_temp.notice_keys() returns text[] language sql as $$
  select array['entity','id','op']
$$;
create function pg_temp.ws_envelope_keys() returns text[] language sql as $$
  select array['entity','id','op','rev','row'] -- rev: D3's counter (0132)
$$;
create function pg_temp.ws_delete_keys() returns text[] language sql as $$
  select array['entity','id','op','rev'] -- rev: D3's counter (0132)
$$;
create function pg_temp.card_tag_row_keys() returns text[] language sql as $$
  select array['board_id','card_id','tag_id']
$$;
create function pg_temp.card_assignee_row_keys() returns text[] language sql as $$
  select array['assigned_at','board_id','card_id','team_id']
$$;
create function pg_temp.card_counter_row_keys() returns text[] language sql as $$
  select array['board_id','card_id','comment_count','last_comment_at']
$$;
create function pg_temp.revision_row_keys() returns text[] language sql as $$
  select array['board_id','revision']
$$;
create function pg_temp.tag_row_keys() returns text[] language sql as $$
  select array['created_at','description','id','name','workspace_id']
$$;
create function pg_temp.team_member_row_keys() returns text[] language sql as $$
  select array['created_at','role','team_id','user_id','workspace_id']
$$;

-- ── fixtures: a scratch board (web + mcp twins), a card, a tag ────────
create temp table twins on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'RT B Web Twin'))
     -> 'data' ->> 'board_id')::uuid as web_id,
  (pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'create_board',
               jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                  'name', 'RT B MCP Twin'))
     -> 'data' ->> 'board_id')::uuid as mcp_id;

-- Board create = the board insert bump + the three default list bumps:
-- ONE insert (the board's revision row is created) and THREE updates
-- (0032's insert..on conflict do update for each list insert) — through
-- BOTH write shapes.
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'revision'
             and event in ('insert', 'update')),
          4::bigint,
          'board_revisions: exactly FOUR revision events at board create (board + 3 lists)');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select mcp_id from twins))
             and payload->>'entity' = 'revision'
             and event in ('insert', 'update')),
          4::bigint,
          'board_revisions: exactly FOUR revision events at board create through MCP too');

create temp table tagf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_tag',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', 'probe-tag'))
          -> 'data' ->> 'tag_id')::uuid as tag_id,
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_list',
               jsonb_build_object('board_id', (select web_id from twins), 'name', 'Join home'))
    -> 'data' ->> 'list_id')::uuid as list_id;
create temp table cardf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
                    jsonb_build_object('list_id', (select list_id from tagf), 'title', 'Join card'))
          -> 'data' ->> 'card_id')::uuid as id;

-- ── 1. card_tags: one event, right topic, exact key set ───────────────
insert into public.card_tags (card_id, tag_id, board_id)
values ((select id from cardf), (select tag_id from tagf), (select web_id from twins));

select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert',
                       (select id from cardf), 'card_tag'),
          1::bigint, 'card_tags insert: exactly ONE insert event on the board topic');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'insert', (select id from cardf), 'card_tag'),
                           pg_temp.join_envelope_keys()),
          'card_tags insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                 'insert', (select id from cardf), 'card_tag')),
          pg_temp.card_tag_row_keys(),
          'card_tags insert: row carries exactly the pinned columns {card_id, tag_id, board_id}');
select is((select (payload->>'entity') || ':' || (payload->>'id')
           from realtime.messages where payload->>'id' = (select id::text from cardf)
             and payload->>'entity' = 'card_tag' limit 1),
          'card_tag:' || (select id::text from cardf),
          'card_tags insert: entity is card_tag and the composite PK''s envelope id is card_id');
select is((select (payload->>'rev')::bigint from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'id' = (select id::text from cardf) and payload->>'entity' = 'card_tag'
           order by inserted_at desc limit 1),
          (select pg_temp.rev(web_id) from twins),
          'card_tags insert: rev equals board_revisions after the change');
update public.card_tags set board_id = board_id where card_id = (select id from cardf);
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'update',
                       (select id from cardf), 'card_tag'),
          1::bigint, 'card_tags update: exactly ONE update event');
delete from public.card_tags where card_id = (select id from cardf);
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'delete',
                       (select id from cardf), 'card_tag'),
          1::bigint, 'card_tags delete: exactly ONE delete event');
-- 0137: a join-table delete carries OLD's row — the fold needs the
-- pairing column (tag_id) a bare card_id cannot place.
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'delete', (select id from cardf), 'card_tag'),
                           pg_temp.join_envelope_keys()),
          'card_tags delete: keys are exactly {entity, id, op, rev, row} (0137)');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                 'delete', (select id from cardf), 'card_tag')),
          pg_temp.card_tag_row_keys(),
          'card_tags delete: row carries exactly the pinned columns, from OLD');

-- ── 2. card_assignees ─────────────────────────────────────────────────
insert into public.card_assignees (card_id, team_id, board_id)
values ((select id from cardf), public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003'),
        (select web_id from twins));

select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert',
                       (select id from cardf), 'card_assignee'),
          1::bigint, 'card_assignees insert: exactly ONE insert event on the board topic');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                 'insert', (select id from cardf),
                                                 'card_assignee')),
          pg_temp.card_assignee_row_keys(),
          'card_assignees insert: row carries exactly the pinned columns');
select is((select payload->>'entity' from realtime.messages
           where payload->>'id' = (select id::text from cardf)
             and payload->>'entity' = 'card_assignee' limit 1),
          'card_assignee', 'card_assignees insert: entity is card_assignee, id is card_id');
select is((select (payload->>'rev')::bigint from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'id' = (select id::text from cardf)
             and payload->>'entity' = 'card_assignee'
           order by inserted_at desc limit 1),
          (select pg_temp.rev(web_id) from twins),
          'card_assignees insert: rev equals board_revisions after the change');
update public.card_assignees set board_id = board_id where card_id = (select id from cardf);
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'update',
                       (select id from cardf), 'card_assignee'),
          1::bigint, 'card_assignees update: exactly ONE update event');
delete from public.card_assignees where card_id = (select id from cardf);
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'delete', (select id from cardf), 'card_assignee'),
                           pg_temp.join_envelope_keys()),
          'card_assignees delete: keys are exactly {entity, id, op, rev, row} (0137)');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                 'delete', (select id from cardf), 'card_assignee')),
          pg_temp.card_assignee_row_keys(),
          'card_assignees delete: row carries exactly the pinned columns, from OLD');

-- ── 3. card_counters: the 0074 maintenance trigger is the write path ──
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
                   jsonb_build_object('card_id', (select id from cardf), 'body', 'probe comment'));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'insert',
                       (select id from cardf), 'card_counter'),
          1::bigint, 'card_counters insert (a comment lands): exactly ONE insert event');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'insert', (select id from cardf), 'card_counter'),
                           pg_temp.join_envelope_keys()),
          'card_counters insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                 'insert', (select id from cardf), 'card_counter')),
          pg_temp.card_counter_row_keys(),
          'card_counters insert: row carries exactly the pinned columns');
select is((select (payload->'row'->>'comment_count')::int
           from realtime.messages where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'id' = (select id::text from cardf) and payload->>'entity' = 'card_counter'
           order by inserted_at desc limit 1),
          (select comment_count from public.card_counters where card_id = (select id from cardf)),
          'card_counters insert: the broadcast row matches the maintained counter');
select is((select (payload->>'rev')::bigint from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'id' = (select id::text from cardf) and payload->>'entity' = 'card_counter'
           order by inserted_at desc limit 1),
          (select pg_temp.rev(web_id) from twins),
          'card_counters insert: rev equals board_revisions (the comment''s bump, committed first)');
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_delete_comment',
                   jsonb_build_object('comment_id',
                     (select id from pg_temp.card_comments where card_id = (select id from cardf)
                      and deleted_at is null order by created_at desc limit 1)));
select is(pg_temp.msgs(pg_temp.topic('board', (select web_id from twins)), 'update',
                       (select id from cardf), 'card_counter'),
          1::bigint, 'card_counters update (a comment is deleted): exactly ONE update event');

-- ── 4. board_revisions: the bump itself broadcasts the revision row ───
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                'insert', null, 'revision'),
                           pg_temp.join_envelope_keys()),
          'board_revisions insert: envelope keys are exactly {entity, id, op, rev, row}');
select is(pg_temp.row_keys(pg_temp.last_payload(pg_temp.topic('board', (select web_id from twins)),
                                                 'insert', null, 'revision')),
          pg_temp.revision_row_keys(),
          'board_revisions insert: row carries exactly {board_id, revision}');
select is((select (payload->'row'->>'revision')::bigint
           from realtime.messages where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'revision'
           order by inserted_at desc limit 1),
          (select pg_temp.rev(web_id) from twins),
          'board_revisions: the broadcast revision equals board_revisions (the rev itself)');

-- ── 5. board_access / board_team_access: the D2 id-only notices ───────
-- On a dedicated scratch board: 0129 bumps the topic version when a
-- grant is removed or reduced, so the counts run over ALL versions
-- (pg_temp.msgs_any) and the escalation below (view → edit) raises no
-- bump at all.
create temp table accb on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', 'RT B Access board'))
          -> 'data' ->> 'board_id')::uuid as id;
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_access',
                   jsonb_build_object('board_id', (select id from accb),
                                      'user_id', '5eed0000-0000-4000-8000-000000000003',
                                      'access', 'view'));
select is(pg_temp.msgs_any('board', (select id from accb), 'insert', 'board_access'),
          1::bigint, 'board_access insert: exactly ONE notice on the board topic');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select id from accb)),
                                                'insert', (select id from accb), 'board_access'),
                           pg_temp.notice_keys()),
          'board_access insert: keys are exactly {entity, id, op} — no row, no rev');
select is(pg_temp.msgs(pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                       'insert', (select id from accb), 'board_access'),
          1::bigint, 'board_access insert: exactly ONE notice on the workspace topic too');
update public.board_access set access = 'edit'
where board_id = (select id from accb) and team_id in (select t.id from public.teams t where t.kind = 'person' and t.account_id = '5eed0000-0000-4000-8000-000000000003');
select is(pg_temp.msgs_any('board', (select id from accb), 'update', 'board_access'),
          1::bigint, 'board_access update (an escalation): exactly ONE update notice');
delete from public.board_access
where board_id = (select id from accb) and team_id in (select t.id from public.teams t where t.kind = 'person' and t.account_id = '5eed0000-0000-4000-8000-000000000003');
select is(pg_temp.msgs_any('board', (select id from accb), 'delete', 'board_access'),
          1::bigint, 'board_access delete (a revocation): exactly ONE delete notice');
select ok(pg_temp.keys_are(pg_temp.last_payload_any('board', (select id from accb),
                                                    'delete', 'board_access'),
                           pg_temp.notice_keys()),
          'board_access delete: keys are exactly {entity, id, op} — no row, no rev');

create temp table teamf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_team',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', 'Probe team'))
          -> 'data' ->> 'team_id')::uuid as id;
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_set_board_team_access',
                   jsonb_build_object('board_id', (select id from accb),
                                      'team_id', (select id from teamf), 'access', 'view'));
select is(pg_temp.msgs_any('board', (select id from accb), 'insert', 'board_team_access'),
          1::bigint, 'board_team_access insert: exactly ONE notice on the board topic');
select is(pg_temp.msgs(pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                       'insert', (select id from accb), 'board_team_access'),
          1::bigint, 'board_team_access insert: exactly ONE notice on the workspace topic too');
select ok(pg_temp.keys_are(pg_temp.last_payload(pg_temp.topic('board', (select id from accb)),
                                                'insert', (select id from accb),
                                                'board_team_access'),
                           pg_temp.notice_keys()),
          'board_team_access insert: keys are exactly {entity, id, op} — no row, no rev');
delete from public.board_access
where board_id = (select id from accb) and team_id = (select id from teamf);
select is(pg_temp.msgs_any('board', (select id from accb), 'delete', 'board_team_access'),
          1::bigint, 'board_team_access delete: exactly ONE delete notice');

-- ── 6. tags: full row on the workspace topic, NO rev ──────────────────
select is(pg_temp.msgs(pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                       'insert', (select tag_id from tagf), 'tag'),
          1::bigint, 'tags insert (web shape): exactly ONE insert event on the workspace topic');
select ok(pg_temp.keys_are(pg_temp.last_payload(
                             pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                             'insert', (select tag_id from tagf), 'tag'),
                           pg_temp.ws_envelope_keys()),
          'tags insert: envelope keys are exactly {entity, id, op, rev, row} (D3''s counter, 0132)');
select is(pg_temp.row_keys(pg_temp.last_payload(
                             pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                             'insert', (select tag_id from tagf), 'tag')),
          pg_temp.tag_row_keys(),
          'tags insert: row carries exactly the pinned columns');
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'rename_tag',
                   jsonb_build_object('tag_id', (select tag_id from tagf), 'name', 'probe-tag-2'));
select is(pg_temp.msgs(pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                       'update', (select tag_id from tagf), 'tag'),
          1::bigint, 'tags update (mcp shape): exactly ONE update event — writer-agnostic');
select is((select payload->'row'->>'name' from realtime.messages
           where topic = pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid)
             and payload->>'id' = (select tag_id::text from tagf) and event = 'update'
           order by inserted_at desc limit 1),
          'probe-tag-2', 'tags update: the row carries the new name');
select lives_ok(
  $f$ do $$ begin
        perform set_config('orbit.purge', 'on', true);
        delete from public.tags where id = (select tag_id from tagf);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'tags delete (the 0067 purge): does not raise');
select ok(pg_temp.keys_are(pg_temp.last_payload(
                             pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                             'delete', (select tag_id from tagf), 'tag'),
                           pg_temp.ws_delete_keys()),
          'tags delete: keys are exactly {entity, id, op, rev} — no row (D3''s counter, 0132)');

-- ── 7. team_members: full row on the workspace topic, NO rev ──────────
-- create_team seated Olivia (a workspace member); add_team_member adds
-- Mia — two inserts with the team's id.
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_team_member',
                   jsonb_build_object('team_id', (select id from teamf),
                                      'user_id', '5eed0000-0000-4000-8000-000000000003'));
select is(pg_temp.msgs(pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                       'insert', (select id from teamf), 'team_member'),
          1::bigint,
          'team_members insert: exactly ONE insert event (an owner is NOT seated by create_team; add_team_member seats Mia)');
select ok(pg_temp.keys_are(pg_temp.last_payload(
                             pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                             'insert', (select id from teamf), 'team_member'),
                           pg_temp.ws_envelope_keys()),
          'team_members insert: envelope keys are exactly {entity, id, op, rev, row} (D3''s counter, 0132)');
select is(pg_temp.row_keys(pg_temp.last_payload(
                             pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                             'insert', (select id from teamf), 'team_member')),
          pg_temp.team_member_row_keys(),
          'team_members insert: row carries exactly the pinned columns');
update public.team_members set role = 'admin'
where team_id = (select id from teamf) and user_id = '5eed0000-0000-4000-8000-000000000003';
select is(pg_temp.msgs(pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                       'update', (select id from teamf), 'team_member'),
          1::bigint, 'team_members update (a role change): exactly ONE update event');
delete from public.team_members
where team_id = (select id from teamf) and user_id = '5eed0000-0000-4000-8000-000000000003';
select is(pg_temp.msgs(pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                       'delete', (select id from teamf), 'team_member'),
          1::bigint, 'team_members delete: exactly ONE delete event');

-- ── 8. A3: a failed send never fails the write ────────────────────────
-- Flip every new broadcast function to SECURITY INVOKER, then write
-- through the web shape (role authenticated): the send then runs as
-- `authenticated`, whose INSERT on a data topic the 0102 write policy
-- refuses (suite 36 proved it) — the send raises at the policy, the
-- guard must swallow it, and the mutation commits with NO message. (A
-- direct SQL insert would run the invoker-flipped trigger as the
-- superuser test role, which bypasses RLS and proves nothing.)
alter function public.rt_board_broadcast_join() security invoker;
alter function public.rt_workspace_broadcast_row() security invoker;
alter function public.rt_board_access_notice() security invoker;

create temp table guard_before on commit drop as
select (select count(*) from realtime.messages
        where topic = pg_temp.topic('board', (select web_id from twins))
          and payload->>'entity' = 'card_tag') as tag_msgs,
       (select max((payload->>'rev')::bigint) from realtime.messages
        where topic = pg_temp.topic('board', (select web_id from twins))) as max_rev;

create temp table guard_tag on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_tag',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', 'guard-tag'))
          -> 'data' ->> 'tag_id')::uuid as tag_id;
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
                   jsonb_build_object('card_id', (select id from cardf),
                                      'tag_ids', jsonb_build_array((select tag_id from guard_tag))));

select is((select count(*) from public.card_tags
           where card_id = (select id from cardf) and tag_id = (select tag_id from guard_tag)),
          1::bigint, 'A3: the write commits when the send raises (invoker-shape refusal)');
select is(pg_temp.msgs(pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid),
                       'insert', (select tag_id from guard_tag), 'tag'),
          0::bigint, 'A3: the failed workspace send delivered nothing');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and payload->>'entity' = 'card_tag')
          - (select tag_msgs from guard_before),
          0::bigint, 'A3: the failed board-topic send delivered nothing');
select is((select count(*) from public.board_revisions
           where board_id = (select web_id from twins)
             and revision > (select max_rev from guard_before)),
          1::bigint, 'A3: board_revisions moved past the last delivered event — the poll heals');

alter function public.rt_board_broadcast_join() security definer;
alter function public.rt_workspace_broadcast_row() security definer;
alter function public.rt_board_access_notice() security definer;

-- ── 9. cascades do not raise; dead scopes are skipped ─────────────────
-- 9a. a live-board card purge: per-row card_tag + card_assignee deletes.
create temp table tagf3 on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_tag',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', 'purge-tag'))
          -> 'data' ->> 'tag_id')::uuid as tag_id;
create temp table purged on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
                    jsonb_build_object('list_id', (select list_id from tagf), 'title', 'Purge me'))
          -> 'data' ->> 'card_id')::uuid as card_id;
select pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
                   jsonb_build_object('card_id', (select card_id from purged),
                                      'tag_ids', jsonb_build_array((select tag_id from tagf3)),
                                      'assignees',
                                      jsonb_build_array(public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003'))));
select lives_ok(
  $f$ do $$ begin
        perform set_config('orbit.purge', 'on', true);
        delete from public.cards where id = (select card_id from purged);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'cascade: a live-board card purge (card_tags/card_assignees cascade) does not raise');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and event = 'delete' and payload->>'entity' = 'card_tag'
             and payload->>'id' = (select card_id::text from purged)),
          1::bigint, 'cascade: the purged card''s card_tag emits its own delete event');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and event = 'delete' and payload->>'entity' = 'card_assignee'
             and payload->>'id' = (select card_id::text from purged)),
          1::bigint, 'cascade: the purged card''s card_assignee emits its own delete event');

-- 9b. a tag purge on a live workspace: per-row card_tag deletes.
create temp table cascade_tag on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_tag',
                    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a'::uuid,
                                       'name', 'cascade-tag'))
          -> 'data' ->> 'tag_id')::uuid as tag_id;
insert into public.card_tags (card_id, tag_id, board_id)
values ((select id from cardf), (select tag_id from cascade_tag), (select web_id from twins));
create temp table ct_before on commit drop as
select count(*) as deletes from realtime.messages
where topic = pg_temp.topic('board', (select web_id from twins))
  and event = 'delete' and payload->>'entity' = 'card_tag'
  and payload->>'id' = (select id::text from cardf);
select lives_ok(
  $f$ do $$ begin
        perform set_config('orbit.purge', 'on', true);
        delete from public.tags where id = (select tag_id from cascade_tag);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'cascade: a tag purge (card_tags cascade) does not raise');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))
             and event = 'delete' and payload->>'entity' = 'card_tag'
             and payload->>'id' = (select id::text from cardf))
          - (select deletes from ct_before),
          1::bigint, 'cascade: the cascaded card_tag emits its own delete event');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid)
             and event = 'delete' and payload->>'entity' = 'tag'
             and payload->>'id' = (select tag_id::text from cascade_tag)),
          1::bigint, 'cascade: the purged tag emits its own delete event on the workspace topic');

-- 9c. a team delete cascade: the team's seats go, the workspace stays.
insert into public.team_members (team_id, user_id)
values ((select id from teamf), '5eed0000-0000-4000-8000-000000000003'::uuid),
       ((select id from teamf), '5eed0000-0000-4000-8000-000000000002'::uuid);
create temp table tm_before on commit drop as
select count(*) as deletes from realtime.messages
where topic = pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid)
  and event = 'delete' and payload->>'entity' = 'team_member'
  and payload->>'id' = (select id::text from teamf);
select lives_ok(
  $f$ do $$ begin
        perform set_config('orbit.purge', 'on', true); -- the 0067 guard stands down for a purge
        delete from public.teams where id = (select id from teamf);
        perform set_config('orbit.purge', '', true);
      end $$; $f$,
  'cascade: a team DELETE (team_members cascade) does not raise');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('workspace', '5eed0000-0000-4000-8001-00000000000a'::uuid)
             and event = 'delete' and payload->>'entity' = 'team_member'
             and payload->>'id' = (select id::text from teamf))
          - (select deletes from tm_before),
          2::bigint, 'cascade: one team_member delete event per cascaded seat (2)');

-- 9d. a workspace DELETE cascades everything: the dead scope is skipped.
create temp table throwaway_ws on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_workspace',
                    jsonb_build_object('name', 'RT B throwaway'))
          -> 'data' ->> 'workspace_id')::uuid as id;
insert into public.tags (workspace_id, name) values ((select id from throwaway_ws), 'doomed');
create temp table tws_before on commit drop as
select count(*) as msgs from realtime.messages
where topic like 'workspace:' || (select id::text from throwaway_ws) || ':%';
select lives_ok(
  $f$ delete from public.workspaces where id = (select id from throwaway_ws); $f$,
  'cascade: a workspace DELETE (tags/teams/boards cascade) does not raise');
select is((select count(*) from realtime.messages
           where topic like 'workspace:' || (select id::text from throwaway_ws) || ':%')
          - (select msgs from tws_before),
          0::bigint, 'cascade: the dead workspace emits nothing (no topic row, no subscriber)');

-- 9e. a board DELETE: card_tags/board_revisions cascade, the dead board
-- is skipped, the 0032/0130 pattern — no raise, no events. (The
-- card_tags row attached in §8's guard write cascades here.)
create temp table cascade_counts on commit drop as
select (select count(*) from realtime.messages
        where topic = pg_temp.topic('board', (select web_id from twins))) as before;
select lives_ok(
  $f$ delete from public.boards where id = (select web_id from twins); $f$,
  'cascade: a board DELETE (card_tags/card_assignees/board_revisions cascade) does not raise');
select is((select count(*) from realtime.messages
           where topic = pg_temp.topic('board', (select web_id from twins))),
          (select "before" from cascade_counts),
          'cascade: the dead board emits nothing (no version row, no subscriber)');

select finish();
rollback;
