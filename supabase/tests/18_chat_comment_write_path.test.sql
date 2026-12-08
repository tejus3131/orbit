-- 18: the single chat/comment write path (card #131, ADR-5 part 3).
--
-- The web server fns and the MCP ops now post, edit and delete comments
-- and board messages through the same per-op functions, with one SQL
-- parser for every mention syntax. This suite pins the parser (every
-- chip form + the #N protections) and the write-path contract with
-- TWIN posts — one the way the web app writes (PostgREST under the
-- caller's JWT), one the way the edge function writes (mcp_exec under
-- service_role) — and proves the notification fan-out is one code path:
-- per-person levels, team and @all mentions, withheld reporting, the
-- quiet 'chat' rows, and the unchanged-edit no-op. Rolls back.

begin;
create extension if not exists pgtap with schema extensions;

select plan(51);

-- Chat and comments as two lists, to keep the assertions readable.
create temp view board_messages with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is null;
create temp view card_comments with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is not null;
grant select, update, delete on board_messages, card_comments to anon, authenticated;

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
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner, Roadmap owner)
-- admin:    5eed0000-0000-4000-8000-000000000002 (ws A admin)
-- member:   5eed0000-0000-4000-8000-000000000003 (Mia — edit on Roadmap,
--           view on Announcements)
-- viewer:   5eed0000-0000-4000-8000-000000000004 (Vic — view on Roadmap)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (Otto — no workspace)
-- beta:     5eed0000-0000-4000-8000-000000000006 (ws B owner)
-- Roadmap:  5eed0000-0000-4000-8003-000000000001
-- Platform: 5eed0000-0000-4000-8003-000000000002 (team-granted board)
-- Announce: 5eed0000-0000-4000-8003-000000000004 (view-only for members)
-- team:     5eed0000-0000-4000-8002-000000000001 (Platform: Mia, Adam)
-- card #1:  5eed0000-0000-4000-8005-000000001001 (Roadmap, created by owner)
-- card #14: 5eed0000-0000-4000-8005-000000001014 (Roadmap, Mia assigned)
-- tag bug:  5eed0000-0000-4000-8006-0000000000a1

-- ── the ONE parser: every mention syntax ──────────────────────────────────
select is((select count(*)::int from public.parse_mentions(
  '[Platform](team:5eed0000-0000-4000-8002-000000000001) [All](all:everyone) [one](card:5eed0000-0000-4000-8005-000000001001) [a board](board:5eed0000-0000-4000-8003-000000000002) [bug](tag:5eed0000-0000-4000-8006-0000000000a1) see #14, but [#x](#12), a#9 and /#7 are not refs')
  where kind = 'team'), 1, 'parser: a mention chip parses');
select is((select ref from public.parse_mentions(
  '[Mia](team:5eed0000-0000-4000-8000-000000000003)') where kind = 'team'),
  '5eed0000-0000-4000-8000-000000000003'::uuid, 'parser: the chip carries the uuid');
select is((select count(*)::int from public.parse_mentions(
  '[Platform](team:5eed0000-0000-4000-8002-000000000001)') where kind = 'team'),
  1, 'parser: team chips parse');
select is((select count(*)::int from public.parse_mentions(
  '[one](card:5eed0000-0000-4000-8005-000000001001)') where kind = 'card'),
  1, 'parser: card chips parse');
select is((select count(*)::int from public.parse_mentions(
  '[a board](board:5eed0000-0000-4000-8003-000000000002)') where kind = 'board'),
  1, 'parser: board chips parse');
select is((select count(*)::int from public.parse_mentions(
  '[bug](tag:5eed0000-0000-4000-8006-0000000000a1)') where kind = 'tag'),
  1, 'parser: tag chips parse');
select is((select count(*)::int from public.parse_mentions(
  '[All](all:everyone) and [ALL](ALL:EVERYONE)') where kind = 'all'),
  2, 'parser: @all parses, any case');
select is((select count(*)::int from public.parse_mentions(
  'see #14 and #3 today') where kind = 'number'),
  2, 'parser: same-board #N references parse');
select is((select num from public.parse_mentions('see #14 today') where kind = 'number'),
  14::bigint, 'parser: #N carries the number');
select is((select count(*)::int from public.parse_mentions(
  'but [#x](#12), a#9 and /#7 are not refs') where kind = 'number'),
  0, 'parser: #N inside a [label](href) span, after word chars or a slash does not parse');
select is((select count(*)::int from public.parse_mentions(
  '](user:5eed0000-0000-4000-8000-000000000003) and ](team:zzz)') where kind = 'team'),
  0, 'parser: an old user: link and a non-uuid target do not parse');

-- ── twin comments: one per write path ─────────────────────────────────────
create temp table twins on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
               jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                  'body', 'Twin comment — hey [Vic](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004') || ')')) -> 'data') as web_data,
  (pg_temp.mcp('5eed0000-0000-4000-8000-000000000003'::uuid, 'add_comment',
               jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                  'body', 'Twin comment — hey [Vic](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004') || ')')) -> 'data') as mcp_data;

select ok((select web_data->>'comment_id' from twins) is not null,
          'web: addComment lands through mcp_add_comment');
select ok((select mcp_data->>'comment_id' from twins) is not null,
          'mcp: add_comment lands through mcp_exec');
select is((select web_data->'delivered_mentions' from twins),
          (select mcp_data->'delivered_mentions' from twins),
          'delivered_mentions: the two paths return the identical shape');
select is((select web_data->'withheld_mentions' from twins),
          (select mcp_data->'withheld_mentions' from twins),
          'withheld_mentions: the two paths return the identical shape');
select is((select web_data->'delivered_mentions' from twins),
          jsonb_build_array('5eed0000-0000-4000-8000-000000000004'),
          'a direct mention of a viewer who can see the board is delivered');
select is((select jsonb_array_length(web_data->'withheld_mentions'->'users') from twins),
          0, 'no withheld users when every target can see the board');
select is((select count(*)::int from pg_temp.notices n
            where n.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and n.kind = 'mention'
              and n.user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and n.actor_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and n.body like 'Twin comment%'),
          2, 'both paths inserted the viewer''s loud mention row');
select is((select count(*)::int from pg_temp.notices n
            where n.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and n.kind = 'chat'
              and n.user_id = '5eed0000-0000-4000-8000-000000000001'::uuid
              and n.body like 'Twin comment%'),
          2, 'the card creator (a follower, level all) gets the quiet chat row on both paths');
select is((select count(*)::int from public.events e
            where e.entity_id = ((select web_data->>'comment_id' from twins))::uuid
              and e.kind = 'comment.created' and not e.agent),
          1, 'web: the comment.created trail row is human-stamped');
select is((select count(*)::int from public.events e
            where e.entity_id = ((select mcp_data->>'comment_id' from twins))::uuid
              and e.kind = 'comment.created' and e.agent),
          1, 'mcp: the comment.created trail row is agent-stamped');

-- The seq allocation rides the op: both twins got consecutive rows.
select is((select count(distinct seq)::int from pg_temp.card_comments
            where id in ((select (web_data->>'comment_id')::uuid from twins),
                         (select (mcp_data->>'comment_id')::uuid from twins))),
          2, 'each twin carries its own server-assigned seq');

-- ── withheld reporting: mentions that cannot be delivered ────────────────
-- Otto is a former member here: their person team stays, their seat does not.
select public.join_workspace('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000005', 'member');
select public.end_membership('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000005');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'body', 'Withheld — [Otto](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000005') || ') [Beta](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000b', '5eed0000-0000-4000-8000-000000000006') || ')'))
           -> 'data' -> 'withheld_mentions'),
          jsonb_build_object('users', jsonb_build_array(
            jsonb_build_object('id', '5eed0000-0000-4000-8000-000000000005'::uuid, 'name',
              (select t.name from public.teams t
                where t.id = public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000005'))),
            jsonb_build_object('id', '5eed0000-0000-4000-8000-000000000006'::uuid, 'name', 'Bea Beta')),
            'teams', jsonb_build_array()),
          'mentioned people who cannot see the board are reported withheld; a name from a workspace the caller is not in reads as someone');
select is((select count(*)::int from pg_temp.notices n
            where n.body like 'Withheld%'
              and n.user_id in ('5eed0000-0000-4000-8000-000000000005'::uuid,
                                '5eed0000-0000-4000-8000-000000000006'::uuid)),
          0, 'a withheld mention never inserts a notification row');

-- ── team + @all mentions ──────────────────────────────────────────────────
-- The Platform team is Mia + Adam (seed): a team mention is loud for
-- Adam (mentions_team); the creator-owner is a card FOLLOWER (default
-- level all), not a team member, so she gets the quiet row instead.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'body', 'Team ping [Platform](team:5eed0000-0000-4000-8002-000000000001)'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array('5eed0000-0000-4000-8000-000000000002'),
          'a team mention is loud for each accessible member at mentions_team or all');
select is((select count(*)::int from pg_temp.notices n
            where n.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000002'::uuid
              and n.kind = 'mention'
              and n.body like 'Team ping%'),
          1, 'the team member got the loud mention row');
select is((select count(*)::int from pg_temp.notices n
            where n.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000001'::uuid
              and n.kind = 'chat'
              and n.body like 'Team ping%'),
          1, 'the follower-creator (level all, not a team member) gets the quiet chat row');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'body', 'Broadcast [All](all:everyone)'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array('5eed0000-0000-4000-8000-000000000001', '5eed0000-0000-4000-8000-000000000002',
                            '5eed0000-0000-4000-8000-000000000004'),
          'an @all broadcast reaches the whole audience');

-- A team with no accessible member is reported withheld.
insert into public.teams (id, workspace_id, name) values
  ('5eed0000-0000-4000-8002-0000000000f1', '5eed0000-0000-4000-8001-00000000000a', 'Ghost');
insert into public.team_members (team_id, user_id, role) values
  ('5eed0000-0000-4000-8002-0000000000f1', '5eed0000-0000-4000-8000-000000000005', 'member');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'body', 'Ghost ping [Ghost](team:5eed0000-0000-4000-8002-0000000000f1)'))
           -> 'data' -> 'withheld_mentions' -> 'teams'),
          jsonb_build_array(jsonb_build_object('id', '5eed0000-0000-4000-8002-0000000000f1'::uuid,
                                               'name', 'Ghost')),
          'a team whose members cannot see the board is reported withheld');

-- ── per-person levels (the app's rule, both halves) ──────────────────────
-- The fan-out resolves each person's level through chat_audience_level
-- (0110), so a saved pref wins over the follower default — the app's
-- chatLevelFor honored the same rule. Pinned in both directions: the
-- follower default first, then the mute.
select is((select count(*)::int from pg_temp.notices n
            where n.card_id = '5eed0000-0000-4000-8005-000000001014'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and n.kind = 'chat'
              and n.body like 'Follower comment%'),
          0, 'before the pref: a follower-assignee comment lands no quiet row yet');
-- The owner posts (Mia is card 1014''s assignee — a follower, default
-- level all — and the actor-exclusion must not swallow her row).
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001014'::uuid,
                                'body', 'Follower comment — no mentions'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array(),
          'an unmentioned comment delivers no loud rows');
select is((select count(*)::int from pg_temp.notices n
            where n.card_id = '5eed0000-0000-4000-8005-000000001014'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and n.kind = 'chat'
              and n.body like 'Follower comment%'),
          1, 'the assignee (a follower, default level all) gets the quiet chat row');
-- Now she mutes the card: the saved pref wins over the follower default.
insert into public.channel_state (channel_id, team_id, level) values
  (public.channel_of('card', '5eed0000-0000-4000-8005-000000001014'),
   public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003'), 'none');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001014'::uuid,
                                'body', 'Muted follow-up — still no mentions'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array(),
          'the muted card still delivers no loud rows');
select is((select count(*)::int from pg_temp.notices n
            where n.card_id = '5eed0000-0000-4000-8005-000000001014'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and n.body like 'Muted follow-up%'),
          0, 'a saved ''none'' level wins over the follower default — the mute is honored');

-- ── the provisional echo: a temp card id resolves by client_op ────────────
create temp table tempcard on commit drop as
select ((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
             jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid,
                                'title', 'Chat path host',
                                'client_op', '5eed00ff-0000-4000-8000-000000000d01'::uuid))
           -> 'data' ->> 'card_id')::uuid) as card_id;
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '00000000-0000-0000-0000-0000000000ff'::uuid,
                                'card_client_op', '5eed00ff-0000-4000-8000-000000000d01'::uuid,
                                'body', 'Provisional host comment',
                                'client_op', '5eed00ff-0000-4000-8000-000000000d02'::uuid))
           -> 'data' -> 'message' ->> 'id' is not null),
          true, 'the provisional card id resolves and the comment lands');
select is((select count(*)::int from pg_temp.card_comments
            where card_id = (select card_id from tempcard)
              and body = 'Provisional host comment'
              and client_op = '5eed00ff-0000-4000-8000-000000000d02'::uuid),
          1, 'the comment carries the client_op identity stamp on the resolved card');

-- ── backlinks ride the op (best-effort, never fatal) ──────────────────────
-- The citing comment posts in its OWN statement: a web() call inside a
-- count's WHERE would insert after that statement's snapshot was taken
-- (READ COMMITTED) and read as a missing row.
create temp table citer on commit drop as
select ((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001014'::uuid,
                                'body', 'Citing [#one](card:5eed0000-0000-4000-8005-000000001001) and the [Platform board](board:5eed0000-0000-4000-8003-000000000002)'))
           -> 'data' ->> 'comment_id')::uuid) as comment_id;
select is((select count(*)::int from public.events e
            where e.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and e.kind = 'mentioned'
              and e.detail->>'comment_id' = (select comment_id::text from citer)),
          1, 'a card cited in a comment gets the mentioned backlink row');
select is((select count(*)::int from pg_temp.board_messages m
            where m.board_id = '5eed0000-0000-4000-8003-000000000002'::uuid
              and m.body like '%mentioned this board in a comment%'),
          1, 'a board cited in a comment gets the backlink chat message');

-- ── edits: the unchanged no-op, the marker, the refusal ────────────────────
create temp table editee on commit drop as
select ((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'body', 'Edit me'))
           -> 'data' ->> 'comment_id')::uuid) as comment_id;
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_edit_comment',
             jsonb_build_object('comment_id', (select comment_id from editee),
                                'body', 'Edit me'))
           -> 'data' ->> 'edited'),
          'false', 'an unchanged body is a no-op (no edit marker)');
select is((select edited_at is null from pg_temp.card_comments
            where id = (select comment_id from editee)),
          true, 'the unchanged save stamped nothing');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_edit_comment',
             jsonb_build_object('comment_id', (select comment_id from editee),
                                'body', 'Edited — citing [#fourteen](card:5eed0000-0000-4000-8005-000000001014)'))
           -> 'data' ->> 'edited'),
          'true', 'a changed body edits');
select is((select edited_at is not null from pg_temp.card_comments
            where id = (select comment_id from editee)),
          true, 'the real edit stamps the (edited) marker');
select is((select count(*)::int from public.events e
            where e.card_id = '5eed0000-0000-4000-8005-000000001014'::uuid
              and e.kind = 'mentioned'
              and e.detail->>'comment_id' = (select comment_id::text from editee)
              and e.detail->>'where' = 'comment'),
          1, 'an edit adding a citation writes the backlink (idempotent on the anchor)');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_edit_comment',
             jsonb_build_object('comment_id', '00000000-0000-0000-0000-000000000099'::uuid,
                                'body', 'x'))$q$,
                 'P0001', 'ORB_NOT_FOUND',
                 'a missing comment reads as not-found');
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'body', '   '))$q$,
                 'P0001', 'ORB_VALIDATION',
                 'an empty body is refused');

-- ── board chat: the twin posts + the view gate ────────────────────────────
select throws_ok($q$select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_post_board_message',
             jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000004'::uuid,
                                'body', 'hi'))$q$,
                 'P0001', 'ORB_READ_ONLY',
                 'a viewer-level member cannot post to a view-only board chat');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
             jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                'body', 'Twin chat — [Vic](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004') || ') you around?')
             ) -> 'data' -> 'delivered_mentions'),
          jsonb_build_array('5eed0000-0000-4000-8000-000000000004'),
          'web: postBoardMessage delivers through the shared fan-out');
select is((pg_temp.mcp('5eed0000-0000-4000-8000-000000000001'::uuid, 'post_board_message',
             jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                'body', 'Twin chat mcp — [Vic](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004') || ') you around?')
             ) -> 'data' -> 'delivered_mentions'),
          jsonb_build_array('5eed0000-0000-4000-8000-000000000004'),
          'mcp: post_board_message delivers the identical set');
select is((select count(*)::int from public.events e
            where e.kind = 'chat.message'
              and e.entity_type = 'message'
              and e.board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
              and e.detail = '{}'::jsonb),
          2, 'both board-chat paths log the chat.message trail row');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
             jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                'body', 'Quiet board chat', 'client_op', '5eed00ff-0000-4000-8000-000000000d03'::uuid)
             ) -> 'data' -> 'message' ->> 'author_name'),
          'Olivia Owner', 'the minted row carries the author identity for the web relay');
select is((select count(*)::int from pg_temp.board_messages
            where body = 'Quiet board chat'
              and client_op = '5eed00ff-0000-4000-8000-000000000d03'::uuid),
          1, 'the board message carries the client_op identity stamp');

select * from finish();
rollback;
