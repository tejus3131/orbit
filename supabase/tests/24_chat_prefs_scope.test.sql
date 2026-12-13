-- 24: chat preference reads are scoped (card #248).
--
-- A chat preference row is its owner's private setting: the SELECT
-- policy serves a user exactly their own rows, and the notification
-- fan-out resolves each recipient's level through chat_audience_level
-- — the audience-scoped helper (0110). This suite pins both halves:
-- the read scope (own rows; a user outside the workspace reads no one
-- else's) and the unchanged level behaviour through the write path —
-- 'all' subscribes quietly, the default keeps mentions loud, a mute
-- suppresses everything — at both scopes (a board's chat, a card's
-- comments), plus the description-mention fan-out that shares the
-- helper. Rolls back.

begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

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

create function pg_temp.act_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated')::text, true);
$$;

-- ── fixtures (supabase/seed.sql) ─────────────────────────────────────────
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner, Roadmap owner)
-- admin:    5eed0000-0000-4000-8000-000000000002 (Adam — ws A admin)
-- member:   5eed0000-0000-4000-8000-000000000003 (Mia — edit on Roadmap)
-- viewer:   5eed0000-0000-4000-8000-000000000004 (Vic — view on Roadmap)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (Otto — no workspace)
-- Roadmap:  5eed0000-0000-4000-8003-000000000001
-- card #1:  5eed0000-0000-4000-8005-000000001001 (Roadmap, created by owner)

-- The preference rows the suite resolves. Mia mutes both Roadmap scopes
-- (the board chat and card #1's comments); Vic subscribes to both at
-- 'all'; Otto keeps one row of his own — for a board he cannot see,
-- which is exactly what the audience gate must refuse to resolve.
-- Otto was here once: a person team without a seat.
select public.join_workspace('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000005', 'member');
select public.end_membership('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000005');
insert into public.channel_state (channel_id, team_id, level)
select public.channel_of(v.scope, v.id), public.person_of('5eed0000-0000-4000-8001-00000000000a', v.account), v.level
from (values
  ('5eed0000-0000-4000-8000-000000000003'::uuid, 'board', '5eed0000-0000-4000-8003-000000000001'::uuid, 'none'),
  ('5eed0000-0000-4000-8000-000000000003', 'card', '5eed0000-0000-4000-8005-000000001001', 'none'),
  ('5eed0000-0000-4000-8000-000000000004', 'board', '5eed0000-0000-4000-8003-000000000001', 'all'),
  ('5eed0000-0000-4000-8000-000000000004', 'card', '5eed0000-0000-4000-8005-000000001001', 'all'),
  ('5eed0000-0000-4000-8000-000000000005', 'board', '5eed0000-0000-4000-8003-000000000001', 'mentions_team')
) as v(account, scope, id, level);

-- ── the read scope: a user reads their own rows ──────────────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003');
set local role authenticated;
select is((select count(*)::int from public.channel_state), 2,
          'member: reads exactly their own two preference rows');
select is((select count(*)::int from public.channel_state
            where level = 'all'),
          0, 'member: no one else''s preference rows are visible');
reset role;

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005');
set local role authenticated;
select is((select count(*)::int from public.channel_state), 0,
          'a user who left reads no rows, their own included');
select is(public.get_chat_level('board', '5eed0000-0000-4000-8003-000000000001'), null,
          'and no level for a board they cannot see');
select is((select count(*)::int from public.channels), 0,
          'a user outside the workspace sees no channels');
reset role;

-- ── the helper: levels for the audience, for callers who see the board ──
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001');
set local role authenticated;
select is(public.chat_audience_level('5eed0000-0000-4000-8003-000000000001'::uuid, null,
                                     '5eed0000-0000-4000-8000-000000000004'::uuid),
          'all', 'the helper resolves an audience member''s board-chat level');
select is(public.chat_audience_level('5eed0000-0000-4000-8003-000000000001'::uuid,
                                     '5eed0000-0000-4000-8005-000000001001'::uuid,
                                     '5eed0000-0000-4000-8000-000000000003'::uuid),
          'none', 'the helper resolves an audience member''s card level');
select ok(public.chat_audience_level('5eed0000-0000-4000-8003-000000000004'::uuid,
                                    '5eed0000-0000-4000-8005-000000001001'::uuid,
                                    '5eed0000-0000-4000-8000-000000000003'::uuid) is null,
          'the helper resolves a card level only through the card''s own board');
select ok(public.chat_audience_level('5eed0000-0000-4000-8003-000000000001'::uuid, null,
                                    '5eed0000-0000-4000-8000-000000000005'::uuid) is null,
          'the helper resolves no level for someone outside the board''s audience');
reset role;

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005');
set local role authenticated;
select ok(public.chat_audience_level('5eed0000-0000-4000-8003-000000000001'::uuid, null,
                                    '5eed0000-0000-4000-8000-000000000004'::uuid) is null,
          'the helper resolves no level for a caller who cannot see the board');
reset role;

select ok(not has_function_privilege('anon', 'public.chat_audience_level(uuid, uuid, uuid)', 'execute'),
          'anon cannot execute the level helper');

-- ── board-chat levels through the write path ─────────────────────────────
-- 'all' (Vic): a plain message files the quiet chat row, no loud rows.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
             jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                'body', 'Plain board chat'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array(), 'a plain board message delivers no loud rows');
select is((select count(*)::int from pg_temp.notices n
            where n.user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and n.board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
              and n.kind = 'chat'
              and n.body like 'Plain board chat%'),
          1, 'a board-level ''all'' subscriber gets the quiet chat row');
-- a mute (Mia): even a direct mention delivers nothing at board scope.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
             jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                'body', 'Muted board ping — [Mia](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ')'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array(), 'a board-level mute suppresses a direct mention');
select is((select count(*)::int from pg_temp.notices n
            where n.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and n.board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
              and n.body like 'Muted board ping%'),
          0, 'the muted member gets no board-chat row at all');
-- the default (Adam): a direct mention stays loud.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_post_board_message',
             jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001'::uuid,
                                'body', 'Loud board ping — [Adam](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000002') || ')'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array('5eed0000-0000-4000-8000-000000000002'::uuid),
          'the default level keeps a direct board mention loud');
select is((select count(*)::int from pg_temp.notices n
            where n.user_id = '5eed0000-0000-4000-8000-000000000002'::uuid
              and n.board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
              and n.kind = 'mention'
              and n.body like 'Loud board ping%'),
          1, 'the loud board mention row lands');

-- ── comment levels through the write path (card scope) ───────────────────
-- 'all' (Vic): a plain comment files the quiet chat row, no loud rows.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'body', 'Plain card comment'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array(), 'a plain comment delivers no loud rows');
select is((select count(*)::int from pg_temp.notices n
            where n.user_id = '5eed0000-0000-4000-8000-000000000004'::uuid
              and n.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and n.kind = 'chat'
              and n.body like 'Plain card comment%'),
          1, 'a card-level ''all'' subscriber gets the quiet chat row');
-- a mute (Mia): even a direct mention delivers nothing at card scope.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'body', 'Muted comment ping — [Mia](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ')'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array(), 'a card-level mute suppresses a direct mention');
select is((select count(*)::int from pg_temp.notices n
            where n.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and n.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and n.body like 'Muted comment ping%'),
          0, 'the muted member gets no comment row at all');
-- the default (Adam): a direct mention stays loud.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_add_comment',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'body', 'Loud comment ping — [Adam](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000002') || ')'))
           -> 'data' -> 'delivered_mentions'),
          jsonb_build_array('5eed0000-0000-4000-8000-000000000002'::uuid),
          'the default level keeps a direct comment mention loud');

-- ── description mentions share the same level resolution ─────────────────
-- The default (Adam) notifies; the mute (Mia) does not.
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'description', 'Described — ping [Adam](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000002') || ')'))
           ->> 'ok'), 'true', 'the description update lands');
select is((select count(*)::int from pg_temp.notices n
            where n.user_id = '5eed0000-0000-4000-8000-000000000002'::uuid
              and n.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and n.kind = 'mention'
              and n.body like 'Described%'),
          1, 'a description mention notifies at the default level');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_update_card',
             jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001'::uuid,
                                'description', 'Muted description — ping [Mia](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ')'))
           ->> 'ok'), 'true', 'the muted description update lands');
select is((select count(*)::int from pg_temp.notices n
            where n.user_id = '5eed0000-0000-4000-8000-000000000003'::uuid
              and n.card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
              and n.body like 'Muted description%'),
          0, 'a description mention respects the card-level mute');

select * from finish();
rollback;
