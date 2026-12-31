-- 0175: an answer belongs to the account, every answer is on record, and a
-- deleted account leaves its id for the analytics erasure.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);
\set me '\'5eed0000-0000-4000-8000-000000000005\''
delete from public.account_consents where account_id = :me;
delete from public.consent_log where account_id = :me;
select set_config('request.jwt.claims', '{"sub":"5eed0000-0000-4000-8000-000000000005","role":"authenticated"}', true);

set local role authenticated;
select public.save_consent('v1', false, 'welcome', 'IN');
select is((select terms_version from public.account_consents), 'v1', 'the terms are accepted');
select is((select tracking from public.account_consents), false, 'and being recorded refused');
select is((select tracking_refusals from public.account_consents), 1, 'one no');
select public.save_consent(null, false, 'again', 'IN');
select is((select tracking_refusals from public.account_consents), 2, 'a second no');
select is((select terms_version from public.account_consents), 'v1', 'null leaves the terms alone');
select public.save_consent(null, true, 'again', null);
select is((select tracking_refusals from public.account_consents), 0, 'a yes starts over');
select public.save_consent(null, false, 'settings', null);
select is((select tracking_refusals from public.account_consents), 4, 'turning it off waits longest');
select is((select count(*)::int from public.account_consents), 1, 'people see only their own');
select throws_ok($$ update public.account_consents set tracking = true $$, '42501', null, 'and write only through the function');
select throws_ok($$ select count(*) from public.consent_log $$, '42501', null, 'the log is not theirs to read');
select throws_ok($$ select public.claim_analytics_erasures() $$, '42501', null, 'nor the erasures');
reset role;
select is((select count(*)::int from public.consent_log where account_id = :me), 5, 'every answer is on record');

delete from auth.users where id = :me;
select is((select count(*)::int from public.analytics_erasures where account_id = :me), 1, 'a deleted account waits for its erasure');
update public.analytics_erasures set deleted_at = now() - interval '2 hours' where account_id = :me;
select is((select count(*)::int from public.claim_analytics_erasures() c where c = :me), 1, 'an hour later it is claimed');
select is((select count(*)::int from public.claim_analytics_erasures() c where c = :me), 0, 'once');
select * from finish();
rollback;
