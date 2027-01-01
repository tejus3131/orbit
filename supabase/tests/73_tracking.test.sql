-- 0173: the hourly numbers, who may take them, and that nobody's words are in them.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

set local role authenticated;
select throws_ok($$ select public.take_system_snapshot() $$, '42501', null, 'people cannot take them');
select throws_ok($$ select public.snapshot_due('system', '1 hour') $$, '42501', null, 'nor use up the turn');
select throws_ok($$ select count(*) from public.system_snapshots $$, '42501', null, 'nor see when it was');

reset role;
update public.boards set name = 'Zebra salaries' where id = (select id from public.boards limit 1);
set local role service_role;
create temp table taken on commit drop as select public.take_system_snapshot() as s;
select is((select (s->'totals'->>'accounts')::bigint from taken), (select count(*) from public.accounts), 'it counts');
select ok((select s->'jobs' @> '[{"name":"purge-deleted-accounts"}]' from taken), 'it names the scheduled jobs');
select ok((select jsonb_array_length(s->'workspaces') > 0 from taken), 'the first of a day has every workspace');
select ok((select s::text not like '%Zebra%' from taken), 'and no names people gave');
select ok((select s::text !~ '[0-9a-f]{8}-[0-9a-f]{4}-' from taken), 'nor an id of anyone or anything');
select ok((select s->'queries' @> '[{"target":"(console and migrations)"}]' from taken), 'and it says whose the work on no table of ours is');
select is(public.take_system_snapshot(), null, 'a second one within the hour is nothing');
select * from finish();
rollback;
