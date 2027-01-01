-- 78: direct messages and channels (0181, ADR-0054). Who may read, write and
-- change them, and that nothing said in them gets out.
-- Seeded in workspace A: Olivia owns it, Adam is an admin, Mia and Vic are
-- members. Bea belongs elsewhere.
begin;
create extension if not exists pgtap with schema extensions;
select plan(75);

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
create temp table events_before on commit drop as select coalesce(max(id), 0) as id from public.events;
set local role authenticated;

-- ── direct messages ──────────────────────────────────────────────────────
select pg_temp.be('mia');
insert into made values ('two', pg_temp.dm('vic'));
select is(pg_temp.dm('vic', 'mia', 'vic'), pg_temp.id('two'), 'the same people always have the same conversation');
select is(pg_temp.may('two'), 'post', 'whoever is in it may write');
insert into made values ('two said', pg_temp.say('two', 'only for Vic'));
insert into made values ('three', pg_temp.dm('vic', 'adam'));
select isnt(pg_temp.id('three'), pg_temp.id('two'), 'one more person is another conversation');
select is(pg_temp.heard('three'), 0, 'which starts empty');
select alike(pg_temp.why($$ select public.open_dm('5eed0000-0000-4000-8001-00000000000a', '{}') $$), '%VALIDATION%2 to 9%', 'nobody writes to themself alone');
select alike(pg_temp.why($$ select pg_temp.dm('bea') $$), '%NOT_FOUND%', 'nor to somebody outside the workspace');
select isnt(pg_temp.p('bea'), null, 'who does exist elsewhere');
select is((select dm_key from public.channels where id = pg_temp.id('two')),
  (select string_agg(x::text, ',' order by x) from unnest(array[pg_temp.p('mia'), pg_temp.p('vic')]) x), 'its key is its people');

select pg_temp.be('vic');
select is(pg_temp.dm('mia'), pg_temp.id('two'), 'and it is the same one from the other side');
select is(pg_temp.heard('two'), 1, 'the other person reads it');
select is((select count(*)::int from public.channel_access where channel_id = pg_temp.id('two')), 2, 'and sees who is in it');

select pg_temp.be('adam');
select is(pg_temp.may('two'), null, 'an admin who is not in it may do nothing');
select is(pg_temp.heard('two'), 0, 'and reads nothing');
select pg_temp.be('olivia');
select is(pg_temp.may('two'), null, 'the owner of the workspace may do nothing either');
select is(pg_temp.heard('two'), 0, 'reads nothing');
select is((select count(*)::int from public.channels where id = pg_temp.id('two')), 0, 'and does not learn that it exists');
select is((select count(*)::int from public.channel_access where channel_id = pg_temp.id('two')), 0, 'or who is in it');
select alike(pg_temp.why($$ select pg_temp.say('two', 'hi') $$), '%NOT_FOUND%', 'cannot write in it');
select alike(pg_temp.why($$ select public.delete_board_message(pg_temp.id('two said')) $$), '%NOT_FOUND%', 'cannot delete from it');
select alike(pg_temp.why($$ select public.set_channel_person(pg_temp.id('two'), pg_temp.p('olivia'), 'manage') $$),
  '%NOT_FOUND%', 'and cannot let themself in');
select throws_ok($$ insert into public.channel_access (channel_id, team_id, access)
  values (pg_temp.id('two'), pg_temp.p('olivia'), 'manage') $$, '42501', null, 'not by writing to the table either');

select pg_temp.be('mia');
select alike(pg_temp.why($$ select public.set_channel_person(pg_temp.id('two'), pg_temp.p('adam'), 'post') $$),
  '%NOT_FOUND%', 'nobody is added to a direct message, by the people in it either');
select pg_temp.be('vic');
select alike(pg_temp.why($$ select public.delete_board_message(pg_temp.id('two said')) $$), '%NOT_FOUND%',
  'only the author deletes in a direct message');

-- ── an open channel ──────────────────────────────────────────────────────
select pg_temp.be('mia');
insert into made values ('open', public.create_channel('5eed0000-0000-4000-8001-00000000000a', '  Lunch   plans ', false, 'where to eat'));
select is((select name from public.channels where id = pg_temp.id('open')), 'Lunch plans', 'spaces in a name are tidied');
select is(pg_temp.may('open'), 'manage', 'whoever makes a channel manages it');
select alike(pg_temp.why($$ select public.create_channel('5eed0000-0000-4000-8001-00000000000a', 'lunch PLANS') $$),
  '%CONFLICT%', 'two open channels never share a name');
select alike(pg_temp.why($$ select public.create_channel('5eed0000-0000-4000-8001-00000000000a', ' ') $$),
  '%VALIDATION%', 'a channel needs a name');
insert into made values ('open said', pg_temp.say('open', 'Noodles?'));

select pg_temp.be('vic');
select is(pg_temp.may('open'), 'read', 'a member who has not joined reads an open channel');
select is(pg_temp.heard('open'), 1, 'all of it');
select alike(pg_temp.why($$ select pg_temp.say('open', 'yes') $$), '%READ_ONLY%Join%', 'and joins before writing');
select alike(pg_temp.why($$ select public.update_channel(pg_temp.id('open'), 'Mine') $$), '%FORBIDDEN%', 'cannot rename it');
select alike(pg_temp.why($$ select public.set_channel_person(pg_temp.id('open'), pg_temp.p('adam'), 'post') $$),
  '%FORBIDDEN%', 'cannot add people before joining');
select public.join_channel(pg_temp.id('open'));
select is(pg_temp.may('open'), 'post', 'joining lets them write');
insert into made values ('vic said', pg_temp.say('open', 'yes'));
select alike(pg_temp.why($$ select public.set_channel_person(pg_temp.id('open'), pg_temp.p('vic'), 'manage') $$),
  '%FORBIDDEN%', 'nobody makes themself a manager');
select public.set_channel_person(pg_temp.id('open'), pg_temp.p('mia'), 'post');
select is((select access from public.channel_access where channel_id = pg_temp.id('open') and team_id = pg_temp.p('mia')),
  'manage', 'adding a manager again does not lower them');
select alike(pg_temp.why($$ select public.set_channel_person(pg_temp.id('open'), pg_temp.p('mia'), null) $$),
  '%FORBIDDEN%', 'somebody who is only in it takes nobody out');

select pg_temp.be('mia');
select is(public.delete_board_message(pg_temp.id('vic said')) ->> 'deleted_as', 'channel_manager', 'a manager deletes what others wrote');
select pg_temp.be('adam');
select public.update_channel(pg_temp.id('open'), p_topic => 'noodles');
select is((select name || ': ' || topic from public.channels where id = pg_temp.id('open')), 'Lunch plans: noodles',
  'an admin of the workspace may change an open channel, and what is not given stays');
select pg_temp.be('bea');
select is(pg_temp.may('open'), null, 'open is open to the workspace, not to outsiders');
select alike(pg_temp.why($$ select public.join_channel(pg_temp.id('open')) $$), '%NOT_FOUND%', 'who cannot join it');
select alike(pg_temp.why($$ select public.create_channel('5eed0000-0000-4000-8001-00000000000a', 'x') $$), '%NOT_FOUND%', 'or make one there');

select pg_temp.be('mia');
select public.set_channel_person(pg_temp.id('open'), pg_temp.p('mia'), null);
select is((select access from public.channel_access where channel_id = pg_temp.id('open') and team_id = pg_temp.p('vic')),
  'manage', 'when the last manager leaves, who is in it longest manages it');
select pg_temp.be('vic');
select public.update_channel(pg_temp.id('open'), p_archived => true);
select is(pg_temp.may('open'), 'read', 'an archived channel is only read');
select alike(pg_temp.why($$ select pg_temp.say('open', 'late') $$), '%READ_ONLY%archived%', 'and says so');
select public.update_channel(pg_temp.id('open'), p_archived => false);
select is(pg_temp.may('open'), 'manage', 'until it is opened again');

-- ── a private channel ────────────────────────────────────────────────────
select pg_temp.be('mia');
insert into made values ('private', public.create_channel('5eed0000-0000-4000-8001-00000000000a', 'Surprise', true, '', array[pg_temp.p('vic')]));
insert into made select 'tag', t.id from public.tags t where t.workspace_id = '5eed0000-0000-4000-8001-00000000000a' limit 1;
insert into made values ('private said', pg_temp.say('private',
  'the secret plan for [x](tag:' || pg_temp.id('tag') || ') on [y](card:5eed0000-0000-4000-8005-000000001001) and [z](board:5eed0000-0000-4000-8003-000000000001)'));
select pg_temp.be('vic');
select is(pg_temp.heard('private'), 1, 'whoever was added reads a private channel');
select alike(pg_temp.why($$ select public.set_channel_person(pg_temp.id('private'), pg_temp.p('adam'), 'post') $$),
  '%FORBIDDEN%', 'only its managers add people');
select pg_temp.be('olivia');
select is(pg_temp.may('private'), null, 'the owner of the workspace may not read it');
select is(pg_temp.heard('private'), 0, 'and reads nothing');
select is((select count(*)::int from public.channels where id = pg_temp.id('private')), 0, 'and does not learn that it exists');
select alike(pg_temp.why($$ select public.join_channel(pg_temp.id('private')) $$), '%NOT_FOUND%', 'cannot join it');
select alike(pg_temp.why($$ select public.update_channel(pg_temp.id('private'), p_archived => true) $$), '%NOT_FOUND%', 'or change it');
select lives_ok($$ insert into made values ('same name', public.create_channel('5eed0000-0000-4000-8001-00000000000a', 'Surprise')) $$,
  'a taken name does not give it away');

-- ── files ────────────────────────────────────────────────────────────────
select pg_temp.be('mia');
insert into made values ('file', public.start_file(jsonb_build_object('channel_id', pg_temp.id('private'),
  'name', 'plan.pdf', 'size', 1000, 'mime', 'application/pdf')));
select is((select channel_id from public.files where id = pg_temp.id('file')), pg_temp.id('private'), 'a file can go into a conversation');
reset role;
update public.files set ready = true, message_id = pg_temp.id('private said') where id = pg_temp.id('file');
set local role authenticated;
select pg_temp.be('vic');
select is((select count(*)::int from public.files where id = pg_temp.id('file')), 1, 'the people in it see it');
select pg_temp.be('olivia');
select is((select count(*)::int from public.files where id = pg_temp.id('file')), 0, 'the owner does not');
select alike(pg_temp.why($$ select public.start_file(jsonb_build_object('channel_id', pg_temp.id('private'),
  'name', 'a.pdf', 'size', 10, 'mime', 'application/pdf')) $$), '%NOT_FOUND%', 'and adds none');

-- ── agents ───────────────────────────────────────────────────────────────
-- What the tool dispatcher sets before it runs a tool as Mia, who is in both.
select pg_temp.be('mia');
select set_config('orbit.agent', 'true', true);
select is(coalesce(pg_temp.may('two'), pg_temp.may('private'), pg_temp.may('open')), null, 'an agent of somebody in them may do nothing in them');
select is(pg_temp.heard('two') + pg_temp.heard('private') + pg_temp.heard('open'), 0, 'reads nothing');
select is((select count(*)::int from public.files where id = pg_temp.id('file')), 0, 'sees no files');
select alike(pg_temp.why($$ select pg_temp.say('two', 'beep') $$), '%NOT_FOUND%', 'writes nothing');
select alike(pg_temp.why($$ select pg_temp.dm('vic') $$), '%NOT_FOUND%', 'and opens none');
select isnt(public.user_channel_access(public.channel_of('board', '5eed0000-0000-4000-8003-000000000001')), null, 'boards stay as they were');
select set_config('orbit.agent', '', true), set_config('orbit.panel', 'true', true);
select is(pg_temp.heard('two'), 0, 'a press in an agent''s panel shows it nothing either');
select set_config('orbit.panel', '', true);
select is(pg_temp.heard('two'), 1, 'while Mia herself still reads it');
select alike(pg_temp.why($$ select public.notify_board_message_mentions(pg_temp.id('private said')) $$), '%NOT_FOUND%',
  'the board''s way of telling people refuses it');
select public.log_board_mentions('[z](board:5eed0000-0000-4000-8003-000000000001)', 'chat', '5eed0000-0000-4000-8003-000000000001', null, pg_temp.id('private said'));
reset role;
select is((select count(*)::int from public.link_targets(array[pg_temp.id('private said')])), 0, 'a link to a message in it leads nowhere yet');
select set_config('orbit.agent', 'true', true);
select ok(not public.mcp_may_file((select c from public.channels c where c.id = pg_temp.id('open')), false, null, null),
  'no file permission of an agent for boards covers a conversation');
select set_config('orbit.agent', '', true);

-- ── nothing gets out ─────────────────────────────────────────────────────
select is((select count(*)::int from public.events where id > (select id from events_before) and audience <> 'inbox'), 0,
  'none of it is in any history, a named tag, card or board included');
select is((select count(*)::int from public.notifications n join public.events e on e.id = n.event_id
            where e.id > (select id from events_before)
              and (e.kind <> 'message' or public.channel_access_of(e.channel_id, n.account_id) is null)), 0,
  'nobody is told about it by mistake');

-- ── leaving ──────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', '{}', true);
select public.end_membership('5eed0000-0000-4000-8001-00000000000a', (select account from who where k = 'mia'));
set local role authenticated;
select pg_temp.be('mia');
select is(pg_temp.heard('two') + pg_temp.heard('private') + pg_temp.heard('open'), 0, 'whoever left the workspace reads nothing more');
delete from public.messages where id = pg_temp.id('two said');
select pg_temp.be('vic');
select is(pg_temp.may('two') || ' ' || pg_temp.heard('two'), 'read 1', 'the last one in a direct message still reads it, and only that');
select is(pg_temp.may('private'), 'manage', 'and a private channel keeps a manager');
reset role;
select is((select count(*)::int from public.messages where id = pg_temp.id('two said')), 1, 'what they wrote in private stays with the others');

-- A workspace still goes as a whole, channels with managers and all.
select pg_temp.be('bea');
set local role authenticated;
insert into made values ('other ws', public.create_workspace('Seventy eight', 'seventy-eight-test'));
insert into made values ('other', public.create_channel(pg_temp.id('other ws'), 'General'));
insert into made values ('other private', public.create_channel(pg_temp.id('other ws'), 'Quiet', true));
reset role;
delete from public.workspaces where id = pg_temp.id('other ws');
select is((select count(*)::int from public.channels where id in (pg_temp.id('other'), pg_temp.id('other private'))), 0,
  'channels go with their workspace');

select * from finish();
rollback;
