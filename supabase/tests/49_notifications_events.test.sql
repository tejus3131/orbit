-- 49: notifications point at events (0143, ADR-0031). Who may read an
-- event, what history leaves out, and what a lost board still tells.
-- Seeded: Olivia (…001) owns workspace A, Mia (…003) is a member with
-- edit on Roadmap, Vic (…004) a member, Bea (…006) belongs elsewhere.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

create function pg_temp.as_user(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

select public.notify(jsonb_build_array(
  jsonb_build_object('id', '5eed0000-0000-4000-800a-0000000049a1',
    'user_id', '5eed0000-0000-4000-8000-000000000003', 'kind', 'mention',
    'board_id', '5eed0000-0000-4000-8003-000000000001',
    'card_id', '5eed0000-0000-4000-8005-000000001001',
    'actor_id', '5eed0000-0000-4000-8000-000000000001', 'body', 'probe 49'),
  jsonb_build_object('id', '5eed0000-0000-4000-800a-0000000049a2',
    'user_id', '5eed0000-0000-4000-8000-000000000004', 'kind', 'mention',
    'board_id', '5eed0000-0000-4000-8003-000000000001',
    'card_id', '5eed0000-0000-4000-8005-000000001001',
    'actor_id', '5eed0000-0000-4000-8000-000000000001', 'body', 'probe 49')));

select is(
  (select count(distinct event_id)::int from public.notifications
    where id in ('5eed0000-0000-4000-800a-0000000049a1', '5eed0000-0000-4000-800a-0000000049a2')),
  1, 'rows that say the same thing share one event');
select is(
  (select t.account_id from public.events e
     join public.notifications n on n.event_id = e.id
     join public.teams t on t.id = e.actor_id
    where n.id = '5eed0000-0000-4000-800a-0000000049a1'),
  '5eed0000-0000-4000-8000-000000000001'::uuid,
  'the event names the actor by their person team');

select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003');
select is((select count(*)::int from public.events where detail->>'body' = 'probe 49'), 1,
  'the person told reads the event');
select is(
  (select count(*)::int from public.events
    where card_id = '5eed0000-0000-4000-8005-000000001001'
      and audience = 'board' and detail->>'body' = 'probe 49'),
  0, 'what people were told is not card history');
select throws_ok(
  $$insert into public.events (kind, entity_type, entity_id, board_id, audience)
    values ('mention', 'board', '5eed0000-0000-4000-8003-000000000001',
            '5eed0000-0000-4000-8003-000000000001', 'inbox')$$,
  '42501', null, 'a client writes board history only');
select throws_ok(
  $$select public.notify('[]'::jsonb)$$,
  '42501', null, 'no client calls the writer');
reset role;

select pg_temp.as_user('5eed0000-0000-4000-8000-000000000002');
select is((select count(*)::int from public.events where detail->>'body' = 'probe 49'), 0,
  'an admin who was not told does not read it');
reset role;

-- Losing the board hides what was said about it.
select public.end_membership('5eed0000-0000-4000-8001-00000000000a',
                             '5eed0000-0000-4000-8000-000000000003');
select public.notify(jsonb_build_array(jsonb_build_object(
  'id', '5eed0000-0000-4000-800a-0000000049b1',
  'user_id', '5eed0000-0000-4000-8000-000000000003', 'kind', 'access_revoked',
  'board_id', '5eed0000-0000-4000-8003-000000000001',
  'actor_id', '5eed0000-0000-4000-8000-000000000001')));
select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003');
select is(
  (select count(*)::int from public.notifications where id = '5eed0000-0000-4000-800a-0000000049a1'),
  0, 'the mention is hidden once the board is gone');
select is(
  (select count(*)::int from public.notifications where id = '5eed0000-0000-4000-800a-0000000049b1'),
  1, '"your access was removed" stays readable');
reset role;
select is(
  (select count(*)::int from public.events e
     join public.teams t on t.id = e.subject
    where e.kind = 'member_left' and e.audience = 'workspace'
      and t.account_id = '5eed0000-0000-4000-8000-000000000003'
      and e.workspace_id = '5eed0000-0000-4000-8001-00000000000a'),
  1, 'leaving is workspace history');

-- Someone invited is not a member yet, and still learns who asked.
select public.notify(jsonb_build_array(jsonb_build_object(
  'user_id', '5eed0000-0000-4000-8000-000000000006', 'kind', 'invite',
  'workspace_id', '5eed0000-0000-4000-8001-00000000000a',
  'actor_id', '5eed0000-0000-4000-8000-000000000001',
  'body', 'probe invite', 'href', '/invite/probe-49')));
select pg_temp.as_user('5eed0000-0000-4000-8000-000000000006');
select is(
  (select t.account_id from public.events e
     join public.teams t on t.id = e.actor_id
    where e.detail->>'href' = '/invite/probe-49'),
  '5eed0000-0000-4000-8000-000000000001'::uuid,
  'the invited person reads who invited them');
select is(
  (select count(*)::int from public.teams
    where workspace_id = '5eed0000-0000-4000-8001-00000000000a'),
  1, 'and nothing else of that workspace''s teams');

-- Marking a card read touches only my own rows about that card.
reset role;
select pg_temp.as_user('5eed0000-0000-4000-8000-000000000004');
select lives_ok(
  $$select public.mark_notifications_seen(p_card_id => '5eed0000-0000-4000-8005-000000001001')$$,
  'a card is marked read');
reset role;
select is(
  (select count(*)::int from public.notifications
    where id in ('5eed0000-0000-4000-800a-0000000049a1', '5eed0000-0000-4000-800a-0000000049a2')
      and seen_at is not null),
  1, 'only the reader''s row');

-- Opening the board or card reads its notes, never a request still to be answered.
reset role;
select public.notify(jsonb_build_array(
  jsonb_build_object('id', '5eed0000-0000-4000-800a-0000000049c1',
    'user_id', '5eed0000-0000-4000-8000-000000000004', 'kind', 'access_request',
    'board_id', '5eed0000-0000-4000-8003-000000000001',
    'actor_id', '5eed0000-0000-4000-8000-000000000001',
    'subject_id', '5eed0000-0000-4000-8000-000000000001'),
  jsonb_build_object('id', '5eed0000-0000-4000-800a-0000000049c2',
    'user_id', '5eed0000-0000-4000-8000-000000000004', 'kind', 'access_granted',
    'board_id', '5eed0000-0000-4000-8003-000000000001',
    'actor_id', '5eed0000-0000-4000-8000-000000000001'),
  jsonb_build_object('id', '5eed0000-0000-4000-800a-0000000049c3',
    'user_id', '5eed0000-0000-4000-8000-000000000004', 'kind', 'access_request',
    'board_id', '5eed0000-0000-4000-8003-000000000001',
    'card_id', '5eed0000-0000-4000-8005-000000001001',
    'actor_id', '5eed0000-0000-4000-8000-000000000001',
    'subject_id', '5eed0000-0000-4000-8000-000000000001')));
select pg_temp.as_user('5eed0000-0000-4000-8000-000000000004');
select public.mark_notifications_seen(p_card_id => '5eed0000-0000-4000-8005-000000001001');
select public.mark_notifications_seen(p_board_id => '5eed0000-0000-4000-8003-000000000001');
reset role;
select results_eq(
  $$select seen_at is null from public.notifications
     where id in ('5eed0000-0000-4000-800a-0000000049c1', '5eed0000-0000-4000-800a-0000000049c2',
                  '5eed0000-0000-4000-800a-0000000049c3')
     order by id$$,
  $$values (true), (false), (true)$$,
  'opening a board or card never reads an access request');

select * from finish();
rollback;
