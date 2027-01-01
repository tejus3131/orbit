-- 0187: approved emails go out one after the other, the important ones first.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

delete from public.news_emails;
delete from public.account_deletions;
update public.news_email_settings set gap_hours = 6;
insert into public.news_emails (key, subject, html, plain, tested_at)
values ('blog-2030-01-01', 's', 'h', 'p', now()), ('release-9.0.0', 's', 'h', 'p', now()),
       ('policy-2030-01-01', 's', 'h', 'p', now());
create function pg_temp.approve(p_key text) returns void language sql as $$
  update public.news_emails set approved_at = now() + interval '1 second' where key = p_key $$;

select is(public.news_email_turn(), null, 'nothing is approved, nothing goes out');
select pg_temp.approve('blog-2030-01-01');
select is(public.news_email_turn(), null, 'the blog waits for the answer about the others');
update public.news_emails set tested_at = now() - interval '2 days' where key <> 'blog-2030-01-01';
select is(public.news_email_turn(), 'blog-2030-01-01', 'but only for a day');

select pg_temp.approve('policy-2030-01-01');
select pg_temp.approve('release-9.0.0');
select is(public.news_email_turn(), 'policy-2030-01-01', 'the policy is first');
select is((select count(*) from public.claim_news_email('blog-2030-01-01', 10)), 0::bigint,
  'nobody can send out of turn');

-- All but two have it already, however many accounts there are here.
insert into public.news_email_deliveries (email_key, account_id, claimed_at, sent_at)
select 'policy-2030-01-01', id, now() - interval '3 days', now() - interval '3 days'
  from public.accounts order by created_at offset 2;
select is((select count(*) from public.claim_news_email('policy-2030-01-01', 10)), 2::bigint, 'it goes out');
select is(public.news_email_turn(), 'policy-2030-01-01', 'and keeps its turn until it is done');
select public.finish_news_email(id) from public.news_email_deliveries where sent_at is null;
select is((select count(*) from public.claim_news_email('policy-2030-01-01', 10)), 0::bigint, 'nobody is left');
select isnt((select finished_at from public.news_emails where key = 'policy-2030-01-01'), null, 'so it is done');
select is(public.news_email_turn(), null, 'the next one waits');

update public.news_email_deliveries
   set claimed_at = claimed_at - interval '5 hours', sent_at = sent_at - interval '5 hours';
select is(public.news_email_turn(), null, 'five hours are not enough');
update public.news_email_settings set gap_hours = 4;
select is(public.news_email_turn(), 'release-9.0.0', 'unless the time between two is shorter');
update public.news_email_settings set gap_hours = 6;
select throws_ok('update public.news_email_settings set gap_hours = -1', '23514', null, 'which is never less than nothing');
update public.news_emails set send_now = true where key = 'blog-2030-01-01';
select is(public.news_email_turn(), 'blog-2030-01-01', 'one to send now waits for nothing');
update public.news_emails set approved_at = null where key = 'blog-2030-01-01';
select is(public.news_email_turn(), null, 'but for its approval');
update public.news_emails set send_now = false where key = 'blog-2030-01-01';
select pg_temp.approve('blog-2030-01-01');
update public.news_email_deliveries
   set claimed_at = claimed_at - interval '2 hours', sent_at = sent_at - interval '2 hours';
select is(public.news_email_turn(), 'release-9.0.0', 'after six hours the release follows, before the blog');

set local role authenticated;
select throws_ok('select public.news_email_turn()', '42501', null, 'people cannot look at the queue');
select throws_ok('select * from public.news_email_settings', '42501', null, 'or at its settings');
select * from finish();
rollback;
