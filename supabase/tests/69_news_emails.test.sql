-- 0168: an approved email reaches everybody once, and nothing else is sent.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

delete from public.news_emails;
create function pg_temp.olivia() returns uuid language sql as $$ select '5eed0000-0000-4000-8000-000000000001'::uuid $$;
create function pg_temp.mia() returns uuid language sql as $$ select '5eed0000-0000-4000-8000-000000000003'::uuid $$;
create function pg_temp.people() returns bigint language sql as $$ select count(*) from public.accounts $$;
delete from public.status_settings;
delete from public.account_deletions;
insert into public.news_emails (key, subject, html, plain)
values ('release-9.0.0', 's', 'h', 'p'), ('policy-2030-01-01', 's', 'h', 'p');

select is((select count(*) from public.claim_news_email('release-9.0.0', 100)), 0::bigint, 'nothing goes out before the approval');
select ok(public.claim_news_email_test('release-9.0.0'), 'the first call gets the test copy');
select ok(not public.claim_news_email_test('release-9.0.0'), 'the second does not');
select is((select count(*) from public.claim_news_email('release-9.0.0', 100)), 0::bigint, 'a test is not an approval');

insert into public.status_settings (account_id, news_emails) values (pg_temp.mia(), false);
update public.news_emails set approved_at = now() + interval '1 second' where key = 'release-9.0.0';
select is((select count(*) from public.claim_news_email('release-9.0.0', 1)), 1::bigint, 'as many as asked for');
select is((select count(*) from public.claim_news_email('release-9.0.0', 100)),
  least(pg_temp.people() - 1, 50) - 1, 'then the others');
select is((select count(*) from public.news_email_deliveries where account_id = pg_temp.mia()), 0::bigint, 'not who turned it off');
select is((select count(*) from public.claim_news_email('release-9.0.0', 100)), 0::bigint, 'nobody twice');

update public.news_email_deliveries set claimed_at = now() - interval '3 minutes' where account_id = pg_temp.olivia();
select is((select count(*) from public.claim_news_email('release-9.0.0', 100)), 1::bigint, 'one that was not finished comes back');
select lives_ok($$ select public.finish_news_email(id) from public.news_email_deliveries where account_id = pg_temp.olivia() $$, 'it is finished');
select is((select count(*) from public.claim_news_email('release-9.0.0', 100)), 0::bigint, 'and stays away');

delete from public.news_email_deliveries where account_id <> pg_temp.olivia();
insert into public.account_deletions (account_id) values (pg_temp.olivia());
update public.news_emails set approved_at = now() + interval '1 second' where key = 'policy-2030-01-01';
select is((select count(*) from public.news_email_people('policy-2030-01-01')), pg_temp.people() - 1, 'a policy goes to everybody but who is leaving');
delete from public.account_deletions;

insert into public.news_emails (key, subject, html, plain, approved_at)
values ('blog-2030-01-01', 's', 'h', 'p', now() + interval '1 second');
select is((select count(*) from public.news_email_people('blog-2030-01-01')), pg_temp.people() - 1, 'new posts go to everybody but who turned news off');
select throws_ok($$ insert into public.news_emails (key, subject, html, plain) values ('advert-1', 's', 'h', 'p') $$, '23514', null, 'and there is no other kind');

select ok(public.unsubscribe_news((select id from public.news_email_deliveries where account_id = pg_temp.olivia())), 'the link in the email works');
select ok(not (select news_emails from public.status_settings where account_id = pg_temp.olivia()), 'and turns the news off');
select ok(not public.unsubscribe_news(gen_random_uuid()), 'a made-up link does nothing');

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.olivia(), 'role', 'authenticated')::text, true);
select throws_ok('select * from public.news_email_deliveries', '42501', null, 'nobody can read who got what');
select throws_ok($$ select * from public.claim_news_email('policy-2030-01-01', 1) $$, '42501', null, 'or take the list of people');
select public.set_news_emails(true);
select is(public.get_my_status()->>'news_emails', 'true', 'and everyone can turn it on again');
select * from finish();
rollback;
