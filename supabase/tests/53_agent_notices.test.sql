-- 53: what your agent does tells you (0151). Seeded: Mia (…003) edits
-- Roadmap in workspace A, Olivia (…001) owns it. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

create temp view notices with (security_invoker = true) as
select n.account_id as user_id, e.kind, e.agent, e.detail->>'body' as body, e.card_id,
       a.account_id as actor_id
  from public.notifications n
  join public.events e on e.id = n.event_id
  left join public.teams a on a.id = e.actor_id;

create function pg_temp.mia() returns uuid language sql as
  $$select '5eed0000-0000-4000-8000-000000000003'::uuid$$;
create function pg_temp.card() returns uuid language sql as
  $$select '5eed0000-0000-4000-8005-000000001001'::uuid$$;
create function pg_temp.at(p_user uuid) returns text language sql as $$
  select '[@x](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', p_user) || ')'
$$;
create function pg_temp.told(p_body text, p_user uuid default pg_temp.mia()) returns text[]
language sql as $$
  select coalesce(array_agg(kind order by kind), '{}') from notices
   where user_id = p_user and body like '%' || p_body
$$;

-- Mia's own hand (orbit.agent off) or her agent's: the same functions, the
-- same JWT. Only the flag the MCP dispatcher sets tells them apart.
create function pg_temp.act(p_agent boolean, p_sql text) returns void language plpgsql as $$
declare v_role text := current_user;
begin
  perform set_config('orbit.agent', case when p_agent then 'true' else '' end, true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.mia(), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql;
  perform set_config('role', v_role, true);
  perform set_config('orbit.agent', '', true);
end $$;
create function pg_temp.say(p_agent boolean, p_card uuid, p_body text) returns void
language sql as $$
  select pg_temp.act(p_agent, format('select public.post_message(%L, %L)', (
    select id from public.channels
     where board_id = '5eed0000-0000-4000-8003-000000000001'
       and card_id is not distinct from p_card), p_body))
$$;

select pg_temp.say(false, pg_temp.card(), pg_temp.at(pg_temp.mia()) || ' own hand');
select is(pg_temp.told('own hand'), '{}', 'what you do yourself never notifies you');

select pg_temp.say(true, pg_temp.card(), pg_temp.at(pg_temp.mia()) || ' agent mention');
select is(pg_temp.told('agent mention'), '{mention}', 'your agent mentioning you does');
select ok((select agent and actor_id = pg_temp.mia() from notices where body like '%agent mention'
            and user_id = pg_temp.mia()),
  'the notice says an agent did it, in your name');

select pg_temp.say(true, pg_temp.card(), 'agent comment');
select is(pg_temp.told('agent comment'), '{chat}',
  'its comment on a card you follow is quiet, like a teammate''s');

select pg_temp.say(true, null, 'agent chat');
select is(pg_temp.told('agent chat'), '{}',
  'board chat without a mention stays out, at the default level');
select pg_temp.say(true, null, pg_temp.at(pg_temp.mia()) || ' agent chat mention');
select is(pg_temp.told('agent chat mention'), '{mention}', 'and with one comes in');

-- Someone else is told once, whoever's hand it was.
select pg_temp.say(true, pg_temp.card(),
  pg_temp.at('5eed0000-0000-4000-8000-000000000001') || ' for olivia');
select is(pg_temp.told('for olivia', '5eed0000-0000-4000-8000-000000000001'), '{mention}',
  'others hear exactly what they did before');

update public.cards set description = pg_temp.at(pg_temp.mia()) || ' in the description'
 where id = pg_temp.card();
select pg_temp.act(true,
  format('select public.notify_card_description_mentions(%L)', pg_temp.card()));
select is(pg_temp.told('in the description'), '{mention}', 'a description mention counts');

insert into public.card_assignees (card_id, team_id)
values (pg_temp.card(), public.person_of('5eed0000-0000-4000-8001-00000000000a', pg_temp.mia()))
on conflict do nothing;
create temp table before on commit drop as
  select count(*) as n from notices where user_id = pg_temp.mia() and kind = 'assignment';
select pg_temp.act(true, format('select public.notify_new_assignees(%L, %L)', pg_temp.card(), '{}'));
select is((select count(*) from notices where user_id = pg_temp.mia() and kind = 'assignment'),
  (select n + 1 from before), 'so does being assigned');

-- Turned off.
select pg_temp.act(false, 'select public.set_agent_notices(false)');
select pg_temp.say(true, pg_temp.card(), pg_temp.at(pg_temp.mia()) || ' while off');
select is(pg_temp.told('while off'), '{}', 'off means your agent works in silence');
select is((select workdays from public.status_settings where account_id = pg_temp.mia()),
  '{1,2,3,4,5}'::int[], 'the switch leaves work hours alone');
select pg_temp.act(false, 'select public.set_agent_notices(true)');
select pg_temp.say(true, pg_temp.card(), pg_temp.at(pg_temp.mia()) || ' back on');
select is(pg_temp.told('back on'), '{mention}', 'and on brings it back');

select ok(not has_function_privilege('authenticated', 'public.untold_actor(uuid)', 'execute'),
  'no client asks who is left out');

select * from finish();
rollback;
