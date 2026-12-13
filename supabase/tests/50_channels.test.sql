-- 50: every conversation is a channel (0144, ADR-0032). What each kind
-- answers, the one sending function, who counts as following a card, and
-- read state.
-- Seeded: Olivia (…001) owns workspace A, Mia (…003) is a member with
-- edit on Roadmap, Vic (…004) views it, Bea (…006) belongs elsewhere.
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

create function pg_temp.as_user(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

select is(
  (select count(*)::int from public.cards c
    where not exists (select 1 from public.channels ch
                       where ch.card_id = c.id and ch.kind = 'card'))
  + (select count(*)::int from public.boards b
      where not exists (select 1 from public.channels ch
                         where ch.board_id = b.id and ch.kind = 'board')),
  0, 'every board and card has its channel');

-- A channel and a direct message exist in the schema and open to nobody.
insert into public.channels (id, workspace_id, kind, name)
values ('5eed0000-0000-4000-800f-000000000001', '5eed0000-0000-4000-8001-00000000000a', 'channel', 'general');
insert into public.channel_access (channel_id, team_id, access)
values ('5eed0000-0000-4000-800f-000000000001',
        public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000001'), 'manage');
select throws_ok(
  $$insert into public.channels (workspace_id, kind)
    values ('5eed0000-0000-4000-8001-00000000000a', 'card')$$,
  '23514', null, 'a card channel needs its card');

select pg_temp.as_user('5eed0000-0000-4000-8000-000000000001');
select is(public.user_channel_access('5eed0000-0000-4000-800f-000000000001'), null,
          'a channel without a board opens to nobody yet, its manager included');
reset role;

select pg_temp.as_user('5eed0000-0000-4000-8000-000000000004');
select is(public.user_channel_access(public.channel_of('board', '5eed0000-0000-4000-8003-000000000001')),
          'read', 'a viewer reads board chat');
select is(public.user_channel_access(public.channel_of('card', '5eed0000-0000-4000-8005-000000001001')),
          'post', 'and posts on its cards');
select throws_ok(
  $$insert into public.messages (channel_id, author, body, seq)
    values (public.channel_of('card', '5eed0000-0000-4000-8005-000000001001'),
            public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004'),
            'around the sender', 999)$$,
  '42501', null, 'no client inserts a message itself');

-- Vic posts on card #1 and from then on follows it.
select public.post_message(public.channel_of('card', '5eed0000-0000-4000-8005-000000001001'), 'Vic was here');
reset role;

select pg_temp.as_user('5eed0000-0000-4000-8000-000000000001');
select public.post_message(public.channel_of('card', '5eed0000-0000-4000-8005-000000001001'), 'Answering Vic');
reset role;
select is(
  (select count(*)::int from public.notifications n
     join public.events e on e.id = n.event_id
    where n.account_id = '5eed0000-0000-4000-8000-000000000004'
      and e.kind = 'chat' and e.detail->>'body' = 'Answering Vic'),
  1, 'having posted on a card makes you hear about it');

create temp table card_one on commit drop as
select public.channel_of('card', '5eed0000-0000-4000-8005-000000001001') as id;
grant select on card_one to authenticated;
select pg_temp.as_user('5eed0000-0000-4000-8000-000000000006');
select throws_ok(
  $$select public.post_message((select id from card_one), 'hello')$$,
  'P0001', null, 'an outsider reaches no channel of this workspace');
select is((select count(*)::int from public.messages
            where workspace_id = '5eed0000-0000-4000-8001-00000000000a'), 0,
          'and reads none of its messages');
reset role;

-- The same client_op is one message.
select pg_temp.as_user('5eed0000-0000-4000-8000-000000000003');
create temp table sent on commit drop as
select public.post_message(public.channel_of('board', '5eed0000-0000-4000-8003-000000000001'),
                           'once', '5eed00ff-0000-4000-8000-000000005001') ->> 'id' as first;
select is(
  public.post_message(public.channel_of('board', '5eed0000-0000-4000-8003-000000000001'),
                      'once', '5eed00ff-0000-4000-8000-000000005001') ->> 'id',
  (select first from sent), 'a repeated send answers with the first message');
select is(
  (select m.seq from public.messages m where m.body = 'once'),
  (select last_seq from public.channels
    where id = public.channel_of('board', '5eed0000-0000-4000-8003-000000000001')),
  'and takes no second number');

-- Read state is a message number.
select public.mark_chat_seen('board', '5eed0000-0000-4000-8003-000000000001', now());
select is(
  (select last_read_seq from public.channel_state
    where channel_id = public.channel_of('board', '5eed0000-0000-4000-8003-000000000001')),
  (select max(seq) from public.messages
    where board_id = '5eed0000-0000-4000-8003-000000000001' and card_id is null),
  'reading up to now reads the last message');
select is(
  public.get_chat_seen('board', '5eed0000-0000-4000-8003-000000000001'),
  (select max(created_at) from public.messages
    where board_id = '5eed0000-0000-4000-8003-000000000001' and card_id is null),
  'the screens get that message''s time');
select public.mark_chat_seen('board', '5eed0000-0000-4000-8003-000000000001', '2000-01-01');
select is(
  (select last_read_seq from public.channel_state
    where channel_id = public.channel_of('board', '5eed0000-0000-4000-8003-000000000001')),
  (select max(seq) from public.messages
    where board_id = '5eed0000-0000-4000-8003-000000000001' and card_id is null),
  'reading never moves back');

select public.set_chat_level('card', '5eed0000-0000-4000-8005-000000001001', 'direct');
select is(public.get_chat_level('card', '5eed0000-0000-4000-8005-000000001001'), 'direct',
          'a level is kept');
select public.set_chat_level('card', '5eed0000-0000-4000-8005-000000001001', null);
select is(public.get_chat_level('card', '5eed0000-0000-4000-8005-000000001001'), null,
          'and cleared back to the default');
reset role;

-- Leaving keeps what was said, under the person who said it.
select public.end_membership('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004');
select is(
  (select t.name from public.messages m join public.teams t on t.id = m.author
    where m.body = 'Vic was here'),
  (select t.name from public.teams t
    where t.id = public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004')),
  'the words and the name stay after leaving');

select * from finish();
rollback;
