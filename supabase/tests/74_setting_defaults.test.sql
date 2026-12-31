-- 0174: a default can change for people who never chose, and never for those who did.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);
\set me '\'5eed0000-0000-4000-8000-000000000001\''
delete from public.status_settings where account_id = :me;
update public.accounts set priority_colors = null where id = :me;
select set_config('request.jwt.claims', '{"sub":"5eed0000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('orbit.agent', 'true', true);

select is(public.untold_actor(:me), null, 'built in: my agent notifies me');
select public.give_setting_defaults(:me, '{"agent_notices": false, "priority_colors": true}');
select is(public.untold_actor(:me), :me::uuid, 'and counts when a notice is written');
set local role authenticated;
select is(public.get_my_status()->>'agent_notices', 'false', 'the settings page shows it');
select public.set_agent_notices(true);
select is(public.get_my_status()->>'agent_notices', 'true', 'a choice wins');
select is((select count(*)::int from public.setting_defaults), 2, 'people read their own');
select throws_ok($$ insert into public.setting_defaults values ('5eed0000-0000-4000-8000-000000000001', 'agent_notices', 'true') $$, '42501', null, 'and write none');
select throws_ok($$ select public.give_setting_defaults('5eed0000-0000-4000-8000-000000000001', '{}') $$, '42501', null, 'nor give any');
reset role;
select public.give_setting_defaults(:me, '{"agent_notices": false}');
select is(public.untold_actor(:me), null, 'a later change of default leaves the choice alone');
select public.give_setting_defaults(:me, '{"agent_notices": null}');
select is((select string_agg(key, ',') from public.setting_defaults where account_id = :me), 'priority_colors', 'null takes a default away');
select * from finish();
rollback;
