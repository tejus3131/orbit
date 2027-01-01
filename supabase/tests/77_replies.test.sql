-- 77: a message that answers another one (0177). Seeded: Olivia (…001) owns
-- workspace A, Mia (…003) edits Roadmap. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

create function pg_temp.olivia() returns uuid language sql as
  $$select '5eed0000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.mia() returns uuid language sql as
  $$select '5eed0000-0000-4000-8000-000000000003'::uuid$$;
create function pg_temp.board() returns uuid language sql as
  $$select '5eed0000-0000-4000-8003-000000000001'::uuid$$;
create function pg_temp.card() returns uuid language sql as
  $$select '5eed0000-0000-4000-8005-000000001001'::uuid$$;
create function pg_temp.channel(p_card uuid) returns uuid language sql as $$
  select id from public.channels
   where board_id = pg_temp.board() and card_id is not distinct from p_card
     and kind = case when p_card is null then 'board' else 'card' end
$$;
create function pg_temp.at(p_user uuid) returns text language sql as $$
  select '[@x](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', p_user) || ')'
$$;
create temp table said (tag text primary key, id uuid, answer jsonb) on commit drop;

/** Posts as p_user, by hand or through their agent, and keeps the row under a tag. */
create function pg_temp.say(p_tag text, p_user uuid, p_card uuid, p_body text,
                            p_to text default null, p_agent boolean default false)
returns void language plpgsql as $$
declare v_role text := current_user; v_sent jsonb; v_channel uuid := pg_temp.channel(p_card);
        v_to uuid := (select id from said where tag = p_to);
begin
  perform set_config('orbit.agent', case when p_agent then 'true' else '' end, true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  v_sent := public.post_message(v_channel, p_body, null, v_to);
  perform set_config('role', v_role, true);
  perform set_config('orbit.agent', '', true);
  insert into said values (p_tag, (v_sent->>'id')::uuid, v_sent);
end $$;
/** What p_user was told of the message under a tag. */
create function pg_temp.told(p_tag text, p_user uuid) returns text[] language sql as $$
  select coalesce(array_agg(e.kind order by e.kind), '{}')
    from public.notifications n join public.events e on e.id = n.event_id
   where n.account_id = p_user
     and e.detail->>'body' = (select left(m.body, 200) from public.messages m join said s on s.id = m.id where s.tag = p_tag)
$$;
create function pg_temp.href(p_tag text, p_user uuid) returns text language sql as $$
  select e.detail->>'href' from public.notifications n join public.events e on e.id = n.event_id
   where n.account_id = p_user
     and e.detail->>'body' = (select m.body from public.messages m join said s on s.id = m.id where s.tag = p_tag)
$$;
create function pg_temp.msg(p_tag text) returns uuid language sql as
  $$select id from said where tag = p_tag$$;

-- ── the board chat ────────────────────────────────────────────────────────
select pg_temp.say('hello', pg_temp.olivia(), null, 't77 hello');
select pg_temp.say('answer', pg_temp.mia(), null, 't77 answer', 'hello');
select is((select reply_to from public.messages where id = pg_temp.msg('answer')),
  pg_temp.msg('hello'), 'the message keeps what it answers');
select is(pg_temp.told('answer', pg_temp.olivia()), '{reply}', 'its writer is told, once');
select is(pg_temp.href('answer', pg_temp.olivia()),
  '/b/' || pg_temp.board() || '?chat=' || pg_temp.msg('answer'), 'and lands on the answer itself');
select is((select answer->'notifications'->0->>'href' from said where tag = 'answer'),
  '/b/' || pg_temp.board() || '?chat=' || pg_temp.msg('answer'), 'a push goes there too');
select is(pg_temp.told('answer', pg_temp.mia()), '{}', 'whoever answers is not');

select pg_temp.say('self', pg_temp.olivia(), null, 't77 self', 'hello');
select is(pg_temp.told('self', pg_temp.olivia()), '{}', 'nor whoever answers themselves');

select pg_temp.say('named', pg_temp.mia(), null, pg_temp.at(pg_temp.olivia()) || ' t77 named', 'hello');
select is(pg_temp.told('named', pg_temp.olivia()), '{mention}', 'named and answered is one notice');
select is(pg_temp.href('named', pg_temp.olivia()),
  '/b/' || pg_temp.board() || '?chat=' || pg_temp.msg('named'), 'which lands there as well');
select pg_temp.say('all', pg_temp.mia(), null, '[@all](all:everyone) t77 all', 'hello');
select is(pg_temp.told('all', pg_temp.olivia()), '{reply}', 'an answer is nearer than @all');
select is(pg_temp.href('all', pg_temp.olivia()),
  '/b/' || pg_temp.board() || '?chat=' || pg_temp.msg('all'), 'like every notice, answer or not');

-- ── what people chose to hear ─────────────────────────────────────────────
create function pg_temp.level(p_level text) returns void language sql as $$
  insert into public.channel_state (channel_id, team_id, level)
  values (pg_temp.channel(null),
          public.person_of('5eed0000-0000-4000-8001-00000000000a', pg_temp.olivia()), p_level)
  on conflict (channel_id, team_id) do update set level = excluded.level
$$;
select pg_temp.level('direct');
select pg_temp.say('direct', pg_temp.mia(), null, 't77 direct', 'hello');
select is(pg_temp.told('direct', pg_temp.olivia()), '{reply}', '"only me" lets an answer through');
select pg_temp.level('all');
select pg_temp.say('every', pg_temp.mia(), null, 't77 every', 'hello');
select is(pg_temp.told('every', pg_temp.olivia()), '{reply}', '"everything" does not tell twice');
select pg_temp.level('none');
select pg_temp.say('muted', pg_temp.mia(), null, 't77 muted', 'hello');
select is(pg_temp.told('muted', pg_temp.olivia()), '{}', '"nothing" keeps it out');
select pg_temp.level('mentions_team');

-- ── agents ────────────────────────────────────────────────────────────────
select pg_temp.say('bot', pg_temp.olivia(), null, 't77 bot', null, true);
select pg_temp.say('to bot', pg_temp.mia(), null, 't77 to bot', 'bot');
select is(pg_temp.told('to bot', pg_temp.olivia()), '{reply}',
  'an answer to your agent reaches you');
select pg_temp.say('bot to me', pg_temp.olivia(), null, 't77 bot to me', 'hello', true);
select is(pg_temp.told('bot to me', pg_temp.olivia()), '{reply}', 'so does your agent''s answer to you');
select pg_temp.say('bot to bot', pg_temp.olivia(), null, 't77 bot to bot', 'bot', true);
select is(pg_temp.told('bot to bot', pg_temp.olivia()), '{}', 'your agent answering itself is not news');

-- ── comments ──────────────────────────────────────────────────────────────
select pg_temp.say('comment', pg_temp.olivia(), pg_temp.card(), 't77 comment');
select pg_temp.say('re', pg_temp.mia(), pg_temp.card(), 't77 re', 'comment');
select is(pg_temp.told('re', pg_temp.olivia()), '{reply}', 'a comment works the same');
select is(pg_temp.href('re', pg_temp.olivia()),
  '/b/' || pg_temp.board() || '?card=' || pg_temp.card() || '&tab=comments&comment=' || pg_temp.msg('re'),
  'and opens on that comment');

-- ── one conversation ──────────────────────────────────────────────────────
select throws_like($$select pg_temp.say('x1', pg_temp.mia(), pg_temp.card(), 't77 x1', 'hello')$$,
  '%ORB_NOT_FOUND%', 'a comment cannot answer the board chat');
select throws_like($$select pg_temp.say('x2', pg_temp.mia(), null, 't77 x2', 'comment')$$,
  '%ORB_NOT_FOUND%', 'nor the chat a comment');
select throws_ok(
  format('insert into public.messages (channel_id, author, body, seq, reply_to) values (%L, %L, %L, 999999, %L)',
    pg_temp.channel(pg_temp.card()),
    public.person_of('5eed0000-0000-4000-8001-00000000000a', pg_temp.mia()), 't77 x3', pg_temp.msg('hello')),
  '23514', null, 'the table itself refuses it');
select throws_ok(
  format('update public.messages set reply_to = %L where id = %L', pg_temp.msg('self'), pg_temp.msg('answer')),
  '23514', null, 'and what a message answers never changes');

-- ── what the quote gives away ─────────────────────────────────────────────
select is(public.message_quote(pg_temp.msg('hello'))->>'body', 't77 hello', 'a quote shows the text');
update public.messages set body = 't77 hello again', edited_at = now() where id = pg_temp.msg('hello');
select is(public.message_quote(pg_temp.msg('hello'))->>'body', 't77 hello again', 'as it is now');
update public.messages set deleted_at = now(), deleted_as = 'author' where id = pg_temp.msg('hello');
select is(public.message_quote(pg_temp.msg('hello')) - 'id' - 'user_id',
  '{"agent": false, "body": "", "deleted": true}'::jsonb, 'a deleted one shows none');
select pg_temp.say('late', pg_temp.mia(), null, 't77 late', 'hello');
select is((select reply_to from public.messages where id = pg_temp.msg('late')), pg_temp.msg('hello'),
  'an answer that crossed the delete still stands');

create function pg_temp.quote_for(p_user uuid, p_id uuid) returns jsonb language plpgsql as $$
declare v_role text := current_user; v jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  v := public.message_quote(p_id);
  perform set_config('role', v_role, true);
  return v;
end $$;
select isnt(pg_temp.quote_for(pg_temp.mia(), pg_temp.msg('comment')), null, 'who sees the board sees the quote');
select is(pg_temp.quote_for(gen_random_uuid(), pg_temp.msg('comment')), null, 'who does not gets nothing');

-- ── the tools ─────────────────────────────────────────────────────────────
create function pg_temp.tool(p_op text, p_arg jsonb) returns jsonb language plpgsql as $$
declare v_role text := current_user; v jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.mia(), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute format('select public.mcp_%s($1, $2)', p_op) into v using pg_temp.mia(), p_arg;
  perform set_config('role', v_role, true);
  return v->'data';
end $$;
insert into said (tag, answer) values
  ('tool', pg_temp.tool('add_comment', jsonb_build_object(
    'card_id', pg_temp.card(), 'body', 't77 tool', 'reply_to', pg_temp.msg('comment')))),
  ('tool chat', pg_temp.tool('post_board_message', jsonb_build_object(
    'board_id', pg_temp.board(), 'body', 't77 tool chat', 'reply_to', pg_temp.msg('bot'))));
create function pg_temp.answers(p_id text) returns uuid language sql as
  $$select reply_to from public.messages where id = p_id::uuid$$;
select is(pg_temp.answers((select answer->>'comment_id' from said where tag = 'tool')),
  pg_temp.msg('comment'), 'add_comment takes reply_to');
select is(pg_temp.answers((select answer->>'message_id' from said where tag = 'tool chat')),
  pg_temp.msg('bot'), 'so does post_board_message');
create temp table listed on commit drop as
  select i from jsonb_array_elements(pg_temp.tool('list_comments', jsonb_build_object(
    'card_id', pg_temp.card(), 'order', 'newest', 'limit', 5))->'items') i
  union all
  select i from jsonb_array_elements(pg_temp.tool('list_board_messages', jsonb_build_object(
    'board_id', pg_temp.board(), 'order', 'newest', 'limit', 5))->'items') i;
select is((select i->>'reply_to' from listed where i->>'body' = 't77 tool'),
  pg_temp.msg('comment')::text, 'list_comments gives it back');
select is((select i->>'reply_to' from listed where i->>'body' = 't77 tool chat'),
  pg_temp.msg('bot')::text, 'and so does list_board_messages');

select * from finish();
rollback;
