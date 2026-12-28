-- 0170: a status until a time, one that starts later, and rows only their owner reads.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

create function pg_temp.mine(p_key text) returns text language sql as
  $$ select public.get_my_status() ->> p_key $$;
create function pg_temp.at(p_gap interval) returns text language sql as $$ select (now() + p_gap)::text $$;

select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000001","role":"authenticated"}', true);
insert into public.status_settings (account_id) values ('5eed0000-0000-4000-8000-000000000003')
  on conflict do nothing;
set local role authenticated;

select public.set_my_status(jsonb_build_object('emoji', 'n', 'label', 'now', 'clear_at', pg_temp.at('2 days')));
select is(pg_temp.mine('clear_at')::timestamptz, now() + interval '2 days', 'a status lasts until the chosen time');
select public.set_my_status(jsonb_build_object('emoji', 'l', 'label', 'later', 'dnd', true,
  'starts_at', pg_temp.at('1 hour'), 'clear_at', pg_temp.at('3 hours')));
select is(pg_temp.mine('label'), 'now', 'one for later leaves the status of now');
select is(public.get_my_status()->'scheduled'->>'label', 'later', 'and waits');
select throws_like(format($$ select public.set_my_status(%L) $$, jsonb_build_object('emoji', 'e', 'label', 'x',
  'starts_at', pg_temp.at('3 hours'), 'clear_at', pg_temp.at('1 hour')))
  , '%VALIDATION%', 'an end before the start is refused');
select throws_like(format($$ select public.set_my_status(%L) $$, jsonb_build_object('emoji', 'e', 'label', 'x',
  'clear_at', pg_temp.at('-1 hour'))), '%VALIDATION%', 'so is one in the past');
select throws_like($$ select public.set_my_status('{"emoji":"e","label":"x","starts_at":"soon"}') $$, '%VALIDATION%', 'and no time at all');
select throws_like($$ select public.set_my_status('{"emoji":"e","label":"x","clear_at":"infinity"}') $$, '%VALIDATION%', 'or one without end');
select throws_like(format($$ select public.set_my_status(%L) $$, jsonb_build_object('dnd', true, 'starts_at', pg_temp.at('1 hour')))
  , '%VALIDATION%', 'one for later needs an emoji and a text');
select is((select count(*)::int from public.status_settings), 1, 'nobody reads the settings of others');
select throws_ok($$ select public.start_scheduled_statuses() $$, '42501', null, 'only the database starts them');

reset role;
select public.start_scheduled_statuses();
select is(pg_temp.mine('label'), 'now', 'before its time nothing happens');
update public.status_settings set scheduled = scheduled || jsonb_build_object('starts_at', now() - interval '1 minute')
 where account_id = '5eed0000-0000-4000-8000-000000000001';
select public.start_scheduled_statuses();
select is(pg_temp.mine('label') || pg_temp.mine('dnd'), 'latertrue', 'at its time it takes over');
select is(pg_temp.mine('scheduled'), null, 'and waits no more');

select public.set_my_status(jsonb_build_object('emoji', 'e', 'label', 'again', 'starts_at', pg_temp.at('1 hour')));
select public.set_my_status('{"cancel_scheduled":true}');
select is(pg_temp.mine('label') || coalesce(pg_temp.mine('scheduled'), ''), 'later', 'cancelling leaves the status of now');
select ok((select count(*) = 1 from cron.job where jobname = 'start-scheduled-statuses' and schedule = '* * * * *'), 'the job runs every minute');
select * from finish();
rollback;
