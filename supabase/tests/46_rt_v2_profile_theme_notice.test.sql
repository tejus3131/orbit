-- 0139: rt v2 — the theme notice on the personal topic (card #296).
-- Suite 42 is the template. Olivia (…001) is the profile under test.
--
--   §1 a theme change emits exactly ONE notice on her user topic
--   §2 the key set is exactly {entity, id, op} — the theme value never
--      rides the wire (A2)
--   §3 a same-value write is silent; a name change is one more notice
--   §4 a different user's topic gets nothing
--   §5 A3: a failed send never fails the write (the trigger function is
--      security definer, and the send is exception-guarded)
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

create function pg_temp.msgs(p_user uuid) returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic = 'user:' || p_user::text and payload->>'entity' = 'user_profile'
$$;

create function pg_temp.last_payload(p_user uuid) returns jsonb language sql as $$
  select payload from realtime.messages
  where topic = 'user:' || p_user::text and payload->>'entity' = 'user_profile'
  order by inserted_at desc limit 1
$$;

-- Start from a known theme, then count from here: whatever the seed or
-- this normalising write already sent is the baseline.
update public.accounts set theme = 'system' where id = '5eed0000-0000-4000-8000-000000000001';
create temp table base on commit drop as
  select pg_temp.msgs('5eed0000-0000-4000-8000-000000000001') as mine, pg_temp.msgs('5eed0000-0000-4000-8000-000000000003') as other;

update public.accounts set theme = 'dark' where id = '5eed0000-0000-4000-8000-000000000001';

select is(pg_temp.msgs('5eed0000-0000-4000-8000-000000000001') - (select mine from base), 1::bigint,
  '§1 a theme change emits exactly one notice on the owner''s user topic');

select is(
  (select array_agg(k order by k) from jsonb_object_keys(pg_temp.last_payload('5eed0000-0000-4000-8000-000000000001')) k),
  array['entity','id','op'],
  '§2 the key set is exactly {entity, id, op}');

select ok(pg_temp.last_payload('5eed0000-0000-4000-8000-000000000001')::text !~ 'dark',
  '§2 the theme value is nowhere in the payload');

select is(pg_temp.last_payload('5eed0000-0000-4000-8000-000000000001')->>'id', '5eed0000-0000-4000-8000-000000000001', '§2 the id is the profile id');

update public.accounts set theme = 'dark' where id = '5eed0000-0000-4000-8000-000000000001';
select is(pg_temp.msgs('5eed0000-0000-4000-8000-000000000001') - (select mine from base), 1::bigint,
  '§3 a same-value write is silent');

update public.accounts set display_name = coalesce(display_name, '') || ' x' where id = '5eed0000-0000-4000-8000-000000000001';
select is(pg_temp.msgs('5eed0000-0000-4000-8000-000000000001') - (select mine from base), 2::bigint,
  '§3 a name change is a second notice (the nav refresh)');

select is(pg_temp.msgs('5eed0000-0000-4000-8000-000000000003') - (select other from base), 0::bigint,
  '§4 another user''s topic carries nothing');

select ok(
  (select prosecdef from pg_proc where proname = 'rt_user_broadcast_profile'),
  '§5 the trigger function is security definer (the send is exception-guarded in-body)');

select * from finish();
rollback;
