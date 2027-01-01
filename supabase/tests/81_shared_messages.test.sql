-- 81: a message shared into another conversation (0186, ADR-0059).
-- Seeded in workspace A: Olivia owns it, Adam is an admin, Mia and Vic are
-- members. Bea belongs elsewhere.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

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

create function pg_temp.link(p text) returns text language sql as $$ select '[Message](message:' || pg_temp.id(p) || ')' $$;
-- What one person sees shared in a message: the words, and whether they may go there.
create function pg_temp.sees(p_host text) returns text language sql as $$
  select string_agg(s.body || case when s.deleted then '(deleted)' else '' end || '|' || s.can_open || '|' || coalesce(s.place, '-'), ',')
    from public.shared_messages(array[pg_temp.id(p_host)]) s $$;

-- ── which messages a text links to ───────────────────────────────────────
select is(public.linked_messages('see [x](message:aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa) and [y](comment:bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb)'),
  array['aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb']::uuid[], 'mentions of messages and comments');
select is(public.linked_messages('https://o.test/w/x/c/y?chat=aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa https://o.test/m/bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb'),
  array['aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb']::uuid[], 'their addresses');
select is(public.linked_messages('https://o.test/s/AQVAiIiIiEBAQUCBQIiIiIiIiH-BQKqqqqpAQEFAgUCqqqqqqqo (https://o.test/s/AQJAREREREBAQUCBQERERERERH-AQIiIiIhAQEFAgUCIiIiIiIiEQLu7u7tAQEFAgUC7u7u7u7s)'),
  array['aaaaaaaa-4040-4140-8140-aaaaaaaaaaaa', 'bbbbbbbb-4040-4140-8140-bbbbbbbbbbbb']::uuid[], 'and the short ones Orbit copies');
select is(public.linked_messages('/s/nonsensenonsensenonsense [a](card:aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa) hello'), '{}'::uuid[], 'nothing else');

-- ── a private message, shared by someone who can read it ─────────────────
set local role authenticated;
select pg_temp.be('mia');
insert into made values ('secret', pg_temp.dm('olivia')), ('group', pg_temp.dm('adam', 'vic'));
insert into made values ('said', pg_temp.say('secret', 'the plan is ready')), ('other', pg_temp.say('secret', 'keep this one'));
insert into made values ('host', pg_temp.say('group', 'look: ' || pg_temp.link('said')));
select is(pg_temp.sees('host'), 'the plan is ready|true|-', 'who shared it sees it, and may go there');
select pg_temp.be('vic');
select is(pg_temp.sees('host'), 'the plan is ready|false|-', 'so does everyone here, without a way there');
select is(pg_temp.heard('secret'), 0, 'the rest of that conversation stays shut');
select is((select count(*)::int from public.shared_messages(array[pg_temp.id('other')])), 0, 'nothing comes from a message that shares nothing');
select pg_temp.be('olivia');
select is(pg_temp.sees('host'), null, 'who is not in the chat it was shared to sees nothing there');
select pg_temp.be('bea');
select is(pg_temp.sees('host'), null, 'nor does anyone elsewhere');

-- ── someone who cannot read it cannot share it ───────────────────────────
select pg_temp.be('vic');
insert into made values ('guess', pg_temp.say('group', pg_temp.link('other')));
select is(pg_temp.sees('guess'), null, 'an id alone opens nothing');
select pg_temp.be('mia');
select is(pg_temp.sees('guess'), null, 'not even for someone who could read it');
-- An answer further down the line: what was shared with Vic is not his to share.
select pg_temp.be('vic');
insert into made values ('again', pg_temp.say('group', pg_temp.link('said')));
select is(pg_temp.sees('again'), null, 'what somebody shared with me I cannot pass on');

-- ── edits and deletions ──────────────────────────────────────────────────
select pg_temp.be('mia');
select public.edit_conversation_message(pg_temp.id('said'), 'the plan is late');
select pg_temp.be('vic');
select is(pg_temp.sees('host'), 'the plan is late|false|-', 'an edit shows there too');
select pg_temp.be('mia');
select public.edit_conversation_message(pg_temp.id('host'), 'look: ' || pg_temp.link('said') || pg_temp.link('other'));
select is(pg_temp.sees('host'), 'the plan is late|true|-,keep this one|true|-', 'a link added later shares as well');
select public.edit_conversation_message(pg_temp.id('host'), 'look: ' || pg_temp.link('said'));
select is(pg_temp.sees('host'), 'the plan is late|true|-', 'a link taken out stops it');
select public.delete_board_message(pg_temp.id('said'));
select pg_temp.be('vic');
select is(pg_temp.sees('host'), '(deleted)|false|-', 'a deleted message keeps no words');

-- ── its files ────────────────────────────────────────────────────────────
reset role;
insert into made values ('file', gen_random_uuid()), ('loose', gen_random_uuid());
insert into public.files (id, channel_id, uploader, name, mime, size, ready)
select pg_temp.id(f), pg_temp.id('secret'), pg_temp.p('mia'), f || '.pdf', 'application/pdf', 10, true from unnest(array['file', 'loose']) f;
set local role authenticated;
select pg_temp.be('mia');
insert into made values ('with', pg_temp.say('secret', 'here [file.pdf](file:' || pg_temp.id('file') || ')')), ('kept', pg_temp.say('secret', '[loose.pdf](file:' || pg_temp.id('loose') || ')'));
insert into made values ('host2', pg_temp.say('group', pg_temp.link('with')));
select pg_temp.be('vic');
select is((select array_agg(name) from public.files where id in (pg_temp.id('file'), pg_temp.id('loose'))), array['file.pdf'], 'come along, and only its own');
select pg_temp.be('mia');
select public.delete_board_message(pg_temp.id('host2'));
select pg_temp.be('vic');
select is((select count(*)::int from public.files where id = pg_temp.id('file')), 0, 'until the message that shared it is gone');
select is((select count(*)::int from public.shared_messages(array[pg_temp.id('host2')])), 0, 'which shows nothing any more');

-- ── an agent without private talk shares none of it ──────────────────────
select pg_temp.be('mia');
insert into made select 'board', id from public.channels where board_id = '5eed0000-0000-4000-8003-000000000001' and kind = 'board';
select set_config('orbit.agent', 'true', true);
insert into made values ('byagent', pg_temp.say('board', pg_temp.link('kept')));
select set_config('orbit.agent', '', true);
select is(pg_temp.sees('byagent'), null, 'not into a board either');
insert into made values ('byher', pg_temp.say('board', pg_temp.link('kept')));
select isnt(pg_temp.sees('byher'), null, 'she herself can');
insert into made values ('chat', pg_temp.say('board', 'on the board')), ('host3', null);
update made set id = pg_temp.say('group', pg_temp.link('chat')) where k = 'host3';
select is(pg_temp.sees('host3'), 'on the board|true|' || (select name from public.boards where id = '5eed0000-0000-4000-8003-000000000001'), 'a place is named to those who can go there');

select throws_ok('select * from public.message_shares', '42501', null, 'the table itself is nobody''s to read');
select throws_ok('select public.linked_messages(''x'')', '42501', null, 'nor is the parser');

select * from finish();
rollback;
