-- 0189: a page in front holds back pushes, for its own person, until it goes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);
delete from public.pages_in_front;

create function pg_temp.say(p_who uuid, p_page uuid, p_here boolean) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.set_in_front(p_page, p_here);
  reset role;
end $$;
create function pg_temp.pages(p_who uuid) returns int language sql as $$
  select count(*)::int from public.pages_in_front where account_id = p_who and until > now()
$$;
\set mia '''5eed0000-0000-4000-8000-000000000003'''
\set olivia '''5eed0000-0000-4000-8000-000000000001'''
\set desk '''00000000-0000-4000-8000-00000000000a'''
\set phone '''00000000-0000-4000-8000-00000000000b'''

select pg_temp.say(:mia, :desk, true);
select is(pg_temp.pages(:mia), 1, 'a page in front is known');
select pg_temp.say(:mia, :phone, true);
select pg_temp.say(:mia, :phone, false);
select is(pg_temp.pages(:mia), 1, 'the phone goes, the desk stays');
select pg_temp.say(:olivia, :desk, true);
select is(pg_temp.pages(:olivia), 0, 'nobody takes over the page of another');
select pg_temp.say(:olivia, :desk, false);
select is(pg_temp.pages(:mia), 1, 'nor ends it');
update public.pages_in_front set until = now() - interval '1 second';
select is(pg_temp.pages(:mia), 0, 'it lapses');
select pg_temp.say(:mia, :phone, false);
select is((select count(*)::int from public.pages_in_front), 0, 'what lapsed is cleared away');
select ok(not has_table_privilege('authenticated', 'public.pages_in_front', 'select'), 'nobody reads who is there');
select ok(not has_function_privilege('anon', 'public.set_in_front(uuid, boolean)', 'execute'), 'only the signed in');
select * from finish();
rollback;
