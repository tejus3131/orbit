-- 79: unread, notices and live updates of conversations (0182, ADR-0054).
-- Seeded in workspace A: Olivia owns it, Adam is an admin, Mia and Vic are
-- members. Bea belongs elsewhere.
begin;
create extension if not exists pgtap with schema extensions;
select plan(56);

create temp table who (k text primary key, account uuid, person uuid) on commit drop;
insert into who
select x.k, x.a, public.person_of('5eed0000-0000-4000-8001-00000000000a', x.a)
from (values ('olivia', '5eed0000-0000-4000-8000-000000000001'::uuid),
             ('adam',   '5eed0000-0000-4000-8000-000000000002'),
             ('mia',    '5eed0000-0000-4000-8000-000000000003'),
             ('vic',    '5eed0000-0000-4000-8000-000000000004'),
             ('bea',    '5eed0000-0000-4000-8000-000000000006')) x(k, a);
-- Bea as a person of her own workspace.
update who set person = (select t.id from public.teams t
  join public.team_members m on m.team_id = t.id and m.user_id = t.account_id
  where t.kind = 'person' and t.account_id = who.account
    and t.workspace_id <> '5eed0000-0000-4000-8001-00000000000a' limit 1)
where k = 'bea';
create temp table made (k text primary key, id uuid) on commit drop;
grant all on who, made to authenticated;

create function pg_temp.be(p text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', (select account from who where k = p), 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.p(p text) returns uuid language sql as $$ select person from who where k = p $$;
create function pg_temp.id(p text) returns uuid language sql as $$ select id from made where k = p $$;
create function pg_temp.dm(variadic p text[]) returns uuid language sql as $$
  select public.open_dm('5eed0000-0000-4000-8001-00000000000a', array(select person from who where k = any (p))) $$;
create function pg_temp.say(p_in text, p_body text) returns uuid language sql as $$
  select (public.post_message(pg_temp.id(p_in), p_body) ->> 'id')::uuid $$;
create function pg_temp.may(p text) returns text language sql as $$ select public.user_channel_access(pg_temp.id(p)) $$;
create function pg_temp.heard(p text) returns int language sql as $$
  select count(*)::int from public.messages where channel_id = pg_temp.id(p) $$;
create function pg_temp.why(p_sql text) returns text language plpgsql as $f$
declare v_detail text;
begin
  execute p_sql;
  return 'nothing was wrong';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return sqlerrm || ' ' || coalesce(v_detail, '');
end $f$;

create function pg_temp.mine(p text) returns public.channel_state language sql as $$
  select s from public.channel_state s where s.channel_id = pg_temp.id(p) and public.account_of(s.team_id) = auth.uid() $$;
create function pg_temp.unread(p text) returns int language sql as $$
  select unread from public.my_conversations() where id = pg_temp.id(p) $$;
-- What the app would push for a message: "kind name", by name.
create function pg_temp.pushes(p_in text, p_body text, p_reply uuid default null) returns text language sql as $$
  select string_agg((n->>'kind') || ' ' || (select k from who where account = (n->>'user_id')::uuid), ', '
                    order by (select k from who where account = (n->>'user_id')::uuid))
  from jsonb_array_elements(public.post_message(pg_temp.id(p_in), p_body, null, p_reply)->'notifications') n $$;
create function pg_temp.at(p text) returns text language sql as $$ select '[x](team:' || pg_temp.p(p) || ')' $$;
create function pg_temp.sent() returns text language sql security definer as $$
  select coalesce(string_agg(split_part(m.topic, ':', 1) || ' ' || coalesce(w.k, '') || ' ' || (m.payload->>'op'), ', '
                             order by m.topic, m.payload->>'op'), '')
  from realtime.messages m left join who w on m.topic = 'user:' || w.account
  where m.payload->>'entity' = 'conversation' $$;
create function pg_temp.forget() returns void language sql security definer as $$
  delete from realtime.messages where payload->>'entity' = 'conversation' $$;
-- What is unread in my list about a conversation: "kind words".
create function pg_temp.bell(p text) returns text language sql as $$
  select string_agg(e.kind || ' ' || (e.detail->>'body'), ', ' order by e.id)
  from public.notifications n join public.events e on e.id = n.event_id
  where e.channel_id = pg_temp.id(p) and n.account_id = auth.uid() and n.seen_at is null $$;
set local role authenticated;

-- ── the list and its counts ──────────────────────────────────────────────
select pg_temp.be('mia');
insert into made values ('two', pg_temp.dm('vic'));
insert into made values ('open', public.create_channel('5eed0000-0000-4000-8001-00000000000a', 'Seventy nine', false, '', array[pg_temp.p('vic')]));
insert into made values ('private', public.create_channel('5eed0000-0000-4000-8001-00000000000a', 'Quiet nine', true, '', array[pg_temp.p('vic')]));
select is((select count(*)::int from public.my_conversations() where id = pg_temp.id('two')), 1, 'whoever starts a direct message sees it at once');
select pg_temp.be('vic');
select is((select count(*)::int from public.my_conversations() where id = pg_temp.id('two')), 0, 'the other person when something is said');
insert into made values ('asked', pg_temp.dm('mia'));
select is((select count(*)::int from public.my_conversations() where id = pg_temp.id('two')), 1, 'or when they open it themselves');
select pg_temp.be('mia');
select is(pg_temp.pushes('two', 'one'), 'message vic', 'a direct message tells the other person');
select pg_temp.pushes('two', 'two');
select is(pg_temp.unread('two'), 0, 'what I wrote is read');
select pg_temp.be('vic');
select is(pg_temp.unread('two'), 2, 'the other person has two to read');
select is((select people->0->>'name' from public.my_conversations() where id = pg_temp.id('two')), 'Mia Member', 'it is named after the others');
select is(pg_temp.bell('two'), 'message two', 'the bell has one line for it, with the newest words');
select is((select named from public.my_conversations() where id = pg_temp.id('two')), false, 'which does not count as being named');
select public.read_conversation(pg_temp.id('two'), 1);
select is(pg_temp.unread('two'), 1, 'reading one leaves one');
select is(pg_temp.bell('two'), 'message two', 'and the notice of the one not read yet');
select public.read_conversation(pg_temp.id('two'), 99);
select is(pg_temp.unread('two'), 0, 'reading all leaves none');
select is(pg_temp.bell('two'), null, 'and the bell has nothing new');
select is((select count(*)::int from public.events where channel_id = pg_temp.id('two')), 1, 'the line it replaced left nothing behind');
select is((pg_temp.mine('two')).last_read_seq, 2::bigint, 'never further than what was said');
select public.read_conversation(pg_temp.id('two'), 1);
select is((pg_temp.mine('two')).last_read_seq, 2::bigint, 'and never back');
select pg_temp.be('olivia');
select is((select string_agg(name, ', ') from public.my_conversations() where id in (pg_temp.id('two'), pg_temp.id('open'), pg_temp.id('private'))),
  'Seventy nine', 'the owner sees the open channel only');
select is((select joined::text || ' ' || manages::text from public.my_conversations() where id = pg_temp.id('open')), 'false true', 'as one to join, and to look after');
select public.read_conversation(pg_temp.id('two'), 2);
select is((select count(*)::int from public.channel_state where channel_id = pg_temp.id('two')), 0, 'and cannot leave a mark in the others');
select alike(pg_temp.why($$ select public.set_conversation_level(pg_temp.id('private'), 'all') $$), '%NOT_FOUND%', 'nor listen to them');
select pg_temp.be('mia');
select pg_temp.pushes('open', 'before you came');
select pg_temp.be('olivia');
select public.join_channel(pg_temp.id('open'));
select is(pg_temp.unread('open'), 0, 'whoever joins has nothing to catch up on');

-- ── who is told ──────────────────────────────────────────────────────────
select pg_temp.be('mia');
select is(pg_temp.pushes('open', 'just talking'), null, 'a channel tells nobody by itself');
select is(pg_temp.pushes('open', 'hey ' || pg_temp.at('vic')), 'mention vic', 'but whoever is named');
select is(pg_temp.pushes('open', 'all of you [All](all:everyone)'), 'mention olivia, mention vic', 'or everybody in it');
insert into made select 'mias', (public.post_message(pg_temp.id('open'), 'a question')->>'id')::uuid;
select pg_temp.be('vic');
select is(pg_temp.pushes('open', 'an answer', pg_temp.id('mias')), 'reply mia', 'being answered counts too');
select is((select named from public.my_conversations() where id = pg_temp.id('open')), true, 'the list marks where somebody named me');
select is((select count(*)::int from public.notifications n join public.events e on e.id = n.event_id
            where e.channel_id = pg_temp.id('open') and n.seen_at is null), 2, 'the bell has both');
select public.read_conversation(pg_temp.id('open'), 99);
select is((select count(*)::int from public.notifications n join public.events e on e.id = n.event_id
            where e.channel_id = pg_temp.id('open') and n.seen_at is null), 0, 'reading the channel reads them');
select public.set_conversation_level(pg_temp.id('open'), 'none');
select public.set_conversation_level(pg_temp.id('two'), 'none');
select pg_temp.be('olivia');
select public.set_conversation_level(pg_temp.id('open'), 'all');
select pg_temp.be('mia');
select is(pg_temp.pushes('open', 'hey ' || pg_temp.at('vic')), 'message olivia', 'each person is told as much as they asked for');
select is(pg_temp.pushes('two', 'hello?'), null, 'in a direct message as well');
select is((public.post_message(pg_temp.id('private'), 'hey ' || pg_temp.at('adam'))->'withheld_mentions'->'users'->0->>'name'),
  'Adam Admin', 'naming somebody who is not in it says so');
select pg_temp.be('adam');
select is((select count(*)::int from public.events where channel_id = pg_temp.id('private')), 0, 'and they hear nothing');

-- ── named in a channel one has not joined ────────────────────────────────
select pg_temp.be('mia');
select is((select count(*)::int from public.channel_access where channel_id = pg_temp.id('open') and team_id = pg_temp.p('adam')), 0, 'Adam is not in the channel');
select is(pg_temp.pushes('open', 'come and see, ' || pg_temp.at('adam')), 'mention adam, message olivia', 'but anybody may read it, so naming him tells him');
select is((public.post_message(pg_temp.id('open'), 'hey ' || pg_temp.at('adam'))->'withheld_mentions'->'users')::text, '[]', 'and nobody is said to be out of reach');
select is(pg_temp.pushes('open', 'all of you [All](all:everyone)'), 'mention olivia', 'everybody means everybody in it');
select pg_temp.be('adam');
select alike(pg_temp.bell('open'), 'mention come and see,%', 'he finds it in his list');
select public.read_conversation(pg_temp.id('open'), 99);
select is(pg_temp.bell('open'), null, 'until he has looked');

-- ── the list says what the message says ──────────────────────────────────
select pg_temp.be('vic');
select public.set_conversation_level(pg_temp.id('two'), 'all');
select pg_temp.be('mia');
insert into made values ('slip', pg_temp.say('two', 'a slip'));
select public.edit_conversation_message(pg_temp.id('slip'), 'no slip');
select pg_temp.be('vic');
select is(pg_temp.bell('two'), 'message no slip', 'a changed message reads as it does now');
select pg_temp.be('mia');
select public.delete_board_message(pg_temp.id('slip'));
select pg_temp.be('vic');
select is(pg_temp.bell('two'), null, 'and one taken back is gone from the list');
select is((select count(*)::int from public.events where detail->>'body' like '%slip%'), 0, 'with its words');

-- ── changing the words ──────────────────────────────────────────────────
select pg_temp.be('mia');
select public.edit_conversation_message(pg_temp.id('mias'), 'a better question');
select is((select body from public.messages where id = pg_temp.id('mias')), 'a better question', 'my own words can be changed');
select alike(pg_temp.why($$ select public.edit_conversation_message(pg_temp.id('mias'), ' ') $$), '%VALIDATION%', 'not to nothing');
select pg_temp.be('vic');
select alike(pg_temp.why($$ select public.edit_conversation_message(pg_temp.id('mias'), 'no') $$), '%NOT_FOUND%', 'nor by somebody else');

-- ── agents, and people taken out ─────────────────────────────────────────
select pg_temp.be('mia');
select is((select count(*)::int from public.events where channel_id = pg_temp.id('open')), 1, 'Mia reads the notice of her answer');
select set_config('orbit.agent', 'true', true);
select is((select count(*)::int from public.events where channel_id is not null), 0, 'her agent does not');
select is((select count(*)::int from public.my_conversations()), 0, 'and has no conversations');
select set_config('orbit.agent', '', true);
reset role;
select is((public.mcp_exec((select account from who where k = 'mia'), 'list_notifications', '{"limit": 50}')->'data'->'items')::text like '%an answer%',
  false, 'nor does its list of notifications have it');
select set_config('orbit.agent', '', true), set_config('orbit.connection', '', true), set_config('orbit.connection_id', '', true);
set local role authenticated;
select pg_temp.be('mia');
select public.set_channel_person(pg_temp.id('private'), pg_temp.p('olivia'), 'post');
select pg_temp.pushes('private', 'hey ' || pg_temp.at('olivia'));
select pg_temp.be('olivia');
select is((select count(*)::int from public.events where channel_id = pg_temp.id('private')), 1, 'somebody named in a private channel is told');
select pg_temp.be('mia');
select public.set_channel_person(pg_temp.id('private'), pg_temp.p('olivia'), null);
select pg_temp.be('olivia');
select is((select count(*)::int from public.events where channel_id = pg_temp.id('private')), 0, 'and taken out, no longer reads what it said');

-- ── live updates ─────────────────────────────────────────────────────────
select pg_temp.be('mia');
select pg_temp.forget();
select pg_temp.say('two', 'secret words');
select is(pg_temp.sent(), 'user mia update, user vic update', 'a direct message tells its people that something changed');
reset role;
select is((select count(*)::int from realtime.messages where payload::text like '%secret words%'), 0, 'and never what was said');
set local role authenticated;
select pg_temp.forget();
select pg_temp.say('open', 'hello');
select is(pg_temp.sent(), 'workspace  update', 'an open channel tells its workspace');
select pg_temp.forget();
select public.set_channel_person(pg_temp.id('private'), pg_temp.p('vic'), null);
select is(pg_temp.sent(), 'user mia insert, user vic insert', 'somebody taken out hears of it');
select pg_temp.forget();
select public.update_channel(pg_temp.id('private'), 'Louder nine');
select is(pg_temp.sent(), 'user mia insert', 'a new name reaches the people in it');
select pg_temp.forget();
select public.read_conversation(pg_temp.id('two'), 99);
select is(pg_temp.sent(), '', 'reading what is read says nothing');

select * from finish();
rollback;
