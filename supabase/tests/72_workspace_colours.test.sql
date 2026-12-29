-- 0171: the owner sets a workspace's colour, each member may have their own, and
-- nobody sees anyone else's.
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('owner', '5eed0000-0000-4000-8000-000000000001'),
  ('adam',  '5eed0000-0000-4000-8000-000000000002'),
  ('mia',   '5eed0000-0000-4000-8000-000000000003'),
  ('ws',    '5eed0000-0000-4000-8001-00000000000a');
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
create function pg_temp.act_as(p text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p), 'role', 'authenticated')::text, true);
$$;
grant select on ids to authenticated;
create function pg_temp.theme() returns integer language sql as $$
  select colour::integer from public.workspaces where id = pg_temp.id('ws') $$;

select is(pg_temp.theme(), 95, 'a workspace starts in butter');

select pg_temp.act_as('owner');
set local role authenticated;
select lives_ok($$ select public.set_workspace_colour(pg_temp.id('ws'), 235) $$, 'the owner changes the default');
select is(pg_temp.theme(), 235, 'and it is kept');
select throws_ok($$ select public.set_workspace_colour(pg_temp.id('ws'), 360) $$, 'ORB_VALIDATION', 'a hue ends at 359');
select throws_ok($$ select public.set_workspace_colour(pg_temp.id('ws'), null) $$, 'ORB_VALIDATION', 'the default is never empty');

reset role;
select pg_temp.act_as('adam');
set local role authenticated;
select throws_ok($$ select public.set_workspace_colour(pg_temp.id('ws'), 10) $$, 'ORB_FORBIDDEN', 'an admin cannot change it');
select throws_ok($$ update public.workspaces set colour = 10 where id = pg_temp.id('ws') $$, 'ORB_FORBIDDEN', 'not even around the function');

reset role;
select pg_temp.act_as('mia');
set local role authenticated;
select throws_ok($$ select public.set_workspace_colour(pg_temp.id('ws'), 10) $$, 'ORB_FORBIDDEN', 'nor can a member');
select lives_ok($$ select public.set_my_workspace_colour(pg_temp.id('ws'), 300) $$, 'a member picks their own');
select is((select array_agg(colour::integer) from public.person_prefs), array[300], 'and sees it');
select throws_ok($$ select public.set_my_workspace_colour(pg_temp.id('ws'), -1) $$, 'ORB_VALIDATION', 'only a hue');
select throws_ok($$ update public.person_prefs set colour = 1 $$, '42501', null, 'there is no way around the function');
select lives_ok($$ select public.set_my_workspace_colour(pg_temp.id('ws'), null) $$, 'nothing goes back to the default');

reset role;
select pg_temp.act_as('adam');
set local role authenticated;
select is((select count(*)::int from public.person_prefs), 0, 'nobody else sees that choice');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
set local role authenticated;
select throws_ok($$ select public.set_my_workspace_colour(pg_temp.id('ws'), 10) $$, 'ORB_FORBIDDEN', 'an outsider has no colour here');
reset role;
select is((select count(*)::int from realtime.messages where topic = 'user:' || pg_temp.id('mia')
             and payload->>'entity' = 'user_profile' and inserted_at >= now()), 2, 'their other pages hear of both changes');

select * from finish();
rollback;
