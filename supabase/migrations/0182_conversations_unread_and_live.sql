-- 0182: what a person sees of their conversations: the list with its unread
-- counts, who is told of a message, and live updates (ADR-0054).
--
-- A message in a conversation is unread there until it is read. The bell only
-- gets what names or answers somebody. Live updates say that something changed
-- in a conversation and never what, so nothing said travels on a topic.

-- ── notices ──────────────────────────────────────────────────────────────
-- A notice about a conversation belongs to it: it goes when the conversation
-- goes, and who may no longer read that, reads no notice about it. An agent
-- reads neither.
alter table public.events add column channel_id uuid references public.channels(id) on delete cascade;
create index events_channel_idx on public.events (channel_id) where channel_id is not null;
drop policy events_select on public.events;
create policy events_select on public.events for select to authenticated using (
  (channel_id is null or public.user_channel_access(channel_id) is not null)
  and case audience
    when 'board' then public.user_board_access(board_id) is not null
    else (board_id is null or public.user_board_access(board_id) is not null
          or kind in ('access_revoked', 'access_denied'))
     and ((audience = 'workspace' and public.user_workspace_role(workspace_id) is not null)
          or public.i_was_told(id))
  end);

/* Tells the people of a conversation about a new message. Its answer is what
   the app sends to phones and desktops: everything for whoever wants
   everything (in a direct message that is the default), and to the bell only
   being named or answered. */
create function public.tell_of_message(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_msg     public.messages%rowtype;
  v_channel public.channels%rowtype;
  v_me      uuid := auth.uid();
  v_href    text;
  v_all     boolean;
  v_loud    jsonb := '[]'::jsonb;
  v_event   bigint;
  g         record;
begin
  select * into v_msg from public.messages where id = p_message_id;
  select * into v_channel from public.channels where id = v_msg.channel_id;
  v_href := '/w/' || v_channel.workspace_id || '/c/' || v_channel.id || '?chat=' || v_msg.id;
  v_all := exists (select 1 from public.parse_mentions(v_msg.body) pm where pm.kind = 'all');
  for g in
    with named as (
      select distinct s.user_id as uid, t.kind = 'person' as direct
      from public.parse_mentions(v_msg.body) pm
      join public.teams t on t.id = pm.ref
      join public.team_members s on s.team_id = t.id
      where pm.kind = 'team'
    ), person as (
      select t.account_id as uid,
             coalesce(st.level, case when v_channel.kind = 'dm' then 'all' else 'mentions_team' end) as level,
             exists (select 1 from named n where n.uid = t.account_id and n.direct) as is_direct,
             v_all or exists (select 1 from named n where n.uid = t.account_id) as is_team,
             exists (select 1 from public.messages q
                      where q.id = v_msg.reply_to and q.author = t.id) as is_answered
      from public.channel_access a
      join public.teams t on t.id = a.team_id
      join public.team_members s on s.team_id = t.id and s.user_id = t.account_id
      left join public.channel_state st on st.channel_id = a.channel_id and st.team_id = t.id
      where a.channel_id = v_channel.id and t.account_id <> v_me
    )
    select x.kind, array_agg(x.uid order by x.uid) as uids
    from (
      select uid, case when is_direct then 'mention'
                       when is_answered then 'reply'
                       when is_team and level in ('all', 'mentions_team') then 'mention'
                       when level = 'all' then 'message' end as kind
      from person where level <> 'none'
    ) x where x.kind is not null group by x.kind
  loop
    if g.kind <> 'message' then
      insert into public.events (workspace_id, channel_id, actor_id, kind, entity_type, entity_id, detail, audience)
      values (v_channel.workspace_id, v_channel.id, v_msg.author, g.kind, 'channel', v_channel.id,
              jsonb_build_object('body', left(v_msg.body, 200), 'href', v_href), 'inbox')
      returning id into v_event;
      insert into public.notifications (account_id, event_id) select u, v_event from unnest(g.uids) u;
    end if;
    v_loud := v_loud || (select jsonb_agg(jsonb_build_object(
      'user_id', u, 'kind', g.kind, 'card_id', null, 'board_id', null, 'actor_id', v_me,
      'subject_id', null, 'subject_team_id', null, 'href', v_href,
      'where', v_channel.name, 'body', left(v_msg.body, 200))) from unnest(g.uids) u);
  end loop;
  return jsonb_build_object('loud', v_loud, 'withheld_teams', '[]'::jsonb,
    -- Named, but not in it.
    'withheld_users', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.account_id, 'name', t.name) order by t.name)
      from (select distinct pm.ref from public.parse_mentions(v_msg.body) pm where pm.kind = 'team') m
      join public.teams t on t.id = m.ref and t.kind = 'person' and t.workspace_id = v_channel.workspace_id
      where not exists (select 1 from public.channel_access a
                         where a.channel_id = v_channel.id and a.team_id = t.id)), '[]'::jsonb));
end;
$$;
revoke all on function public.tell_of_message(uuid) from public, anon, authenticated;

-- As in 0181, and a message in a conversation is told of and read by its writer.
CREATE OR REPLACE FUNCTION public.post_message(p_channel_id uuid, p_body text, p_client_op uuid DEFAULT NULL::uuid, p_reply_to uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_account uuid := auth.uid();
  v_channel public.channels%rowtype;
  v_access  text;
  v_person  uuid;
  v_id      uuid;
  v_created timestamptz;
  v_new     boolean := false;
  v_where   text;
  v_mention jsonb := '{}'::jsonb;
  v_author  text;
  v_avatar  text;
begin
  if v_account is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select * into v_channel from public.channels where id = p_channel_id;
  v_access := public.user_channel_access(p_channel_id);
  if v_access is null then
    perform public.orb_raise('NOT_FOUND', 'conversation not found or no access', jsonb_build_object('entity', 'channel'));
  end if;
  if v_access = 'read' then
    if v_channel.board_id is null then
      perform public.orb_raise('READ_ONLY',
        case when v_channel.kind = 'dm' then 'Nobody else is left in this conversation'
             when v_channel.archived_at is not null then 'This channel is archived'
             else 'Join this channel to write in it' end, jsonb_build_object('entity', 'channel'));
    end if;
    perform public.orb_raise('READ_ONLY', 'Board chat: read-only — you only have VIEW access to this board. Card comments still work; posting to the board chat does not.', jsonb_build_object('entity', 'board'));
  end if;
  v_where := case when v_channel.card_id is null then 'chat' else 'comment' end;
  if nullif(btrim(coalesce(p_body, '')), '') is null then
    perform public.orb_raise('VALIDATION',
      case v_where when 'chat' then 'Message cannot be empty' else 'Comment cannot be empty' end,
      jsonb_build_object('entity', case v_where when 'chat' then 'message' else 'comment' end));
  end if;
  v_person := public.person_of(v_channel.workspace_id, v_account);

  -- A repeat of a send already stored answers with that message and does
  -- nothing else (an offline replay, a lost reply).
  if p_client_op is not null then
    select m.id, m.created_at into v_id, v_created
    from public.messages m
    where m.client_op = p_client_op and m.author = v_person;
  end if;
  if v_id is null and p_reply_to is not null and not exists (
    select 1 from public.messages q where q.id = p_reply_to and q.channel_id = p_channel_id
  ) then
    perform public.orb_raise('NOT_FOUND',
      'reply_to: no such ' || case when v_channel.board_id is null then 'message in this conversation'
                                   when v_where = 'chat' then 'message in this board chat' else 'comment on this card' end,
      jsonb_build_object('entity', case v_where when 'chat' then 'message' else 'comment' end));
  end if;
  if v_id is null then
    insert into public.messages (channel_id, author, body, seq, client_op, reply_to)
    values (p_channel_id, v_person, left(p_body, 4000),
            public.next_message_seq(p_channel_id), p_client_op, p_reply_to)
    on conflict (client_op) where client_op is not null do nothing
    returning id, created_at into v_id, v_created;
    v_new := v_id is not null;
    if v_id is null then
      select m.id, m.created_at into v_id, v_created
      from public.messages m
      where m.client_op = p_client_op and m.author = v_person;
      if v_id is null then
        perform public.orb_raise('CONFLICT', 'that client_op is already in use');
      end if;
    end if;
  end if;

  if v_new and v_channel.board_id is not null then
    perform public.log_event(
      v_account,
      case v_where when 'chat' then 'chat.message' else 'comment.created' end,
      case v_where when 'chat' then 'message' else 'comment' end,
      v_id, v_channel.board_id, null,
      case v_where when 'chat' then '{}'::jsonb
           else jsonb_build_object('card_id', v_channel.card_id) end);
    -- Best effort: neither a notification nor a backlink loses a message.
    begin
      v_mention := case v_where
        when 'chat' then public.notify_board_message_mentions(v_id)
        else public.notify_comment_mentions(v_id) end;
    exception when others then
      raise warning 'message notifications failed: %', sqlerrm;
      v_mention := '{}'::jsonb;
    end;
    begin
      perform public.log_card_mentions(p_body, v_where, v_channel.board_id, v_channel.card_id, v_id);
      perform public.log_board_mentions(p_body, v_where, v_channel.board_id, v_channel.card_id, v_id);
    exception when others then
      raise warning 'message backlinks failed: %', sqlerrm;
    end;
  end if;

  if v_new and v_channel.board_id is null then
    insert into public.channel_state (channel_id, team_id, last_read_seq)
    select p_channel_id, v_person, m.seq from public.messages m where m.id = v_id
    on conflict (channel_id, team_id)
    do update set last_read_seq = greatest(public.channel_state.last_read_seq, excluded.last_read_seq),
                  updated_at = now();
    begin
      v_mention := public.tell_of_message(v_id);
    exception when others then
      raise warning 'conversation notices failed: %', sqlerrm;
      v_mention := '{}'::jsonb;
    end;
  end if;

  select coalesce(nullif(a.display_name, ''), 'Someone'), nullif(a.avatar_url, '')
    into v_author, v_avatar
  from public.accounts a where a.id = v_account;

  return jsonb_build_object(
    'id', v_id,
    'message', jsonb_build_object('id', v_id, 'created_at', v_created,
                                  'author_id', v_account, 'author_name', v_author,
                                  'avatar_url', v_avatar),
    'delivered_mentions', coalesce((
      select jsonb_agg(distinct t->>'user_id' order by (t->>'user_id'))
      from jsonb_array_elements(coalesce(v_mention->'loud', '[]'::jsonb)) t), '[]'::jsonb),
    'withheld_mentions', jsonb_build_object(
      'users', coalesce(v_mention->'withheld_users', '[]'::jsonb),
      'teams', coalesce(v_mention->'withheld_teams', '[]'::jsonb)),
    -- The loud rows just filed, for web push.
    'notifications', coalesce(v_mention->'loud', '[]'::jsonb));
end;
$function$;

-- ── the list ─────────────────────────────────────────────────────────────
-- Whoever comes into a channel has nothing to catch up on.
create function public.start_reading_here()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.channel_state (channel_id, team_id, last_read_seq)
  select c.id, new.team_id, c.last_seq from public.channels c
  where c.id = new.channel_id and c.kind = 'channel'
  on conflict (channel_id, team_id) do update
    set last_read_seq = excluded.last_read_seq, updated_at = now();
  return null;
end;
$$;
revoke all on function public.start_reading_here() from public, anon, authenticated;
create trigger channel_access_reading after insert on public.channel_access
  for each row execute function public.start_reading_here();

/* The caller's conversations in every workspace, and the open channels they
   could join. A new direct message shows to the others with its first words, or
   when they open it themselves. */
create function public.my_conversations()
returns table (
  id uuid, workspace_id uuid, kind text, name text, topic text, private boolean, archived boolean,
  joined boolean, access text, manages boolean, level text, unread int, named boolean,
  last_seq bigint, last_read_seq bigint, last_at timestamptz, people jsonb)
language sql
stable security definer
set search_path = public
as $$
  select c.id, c.workspace_id, c.kind, c.name, c.topic, c.private, c.archived_at is not null,
         a.team_id is not null, public.channel_access_of(c.id, me.account_id),
         c.kind = 'channel' and public.manages_channel(c), st.level,
         case when a.team_id is null then 0 else (
           select count(*)::int from (
             select 1 from public.messages m
             where m.channel_id = c.id and m.seq > coalesce(st.last_read_seq, 0)
               and m.author is distinct from me.id and m.deleted_at is null
             limit 100) u) end,
         exists (select 1 from public.events e
                   join public.notifications n on n.event_id = e.id
                  where e.channel_id = c.id and n.account_id = me.account_id and n.seen_at is null),
         c.last_seq, coalesce(st.last_read_seq, 0),
         (select m.created_at from public.messages m where m.channel_id = c.id order by m.seq desc limit 1),
         case when c.kind = 'dm' then (
           select jsonb_agg(jsonb_build_object(
                    'person_id', t.id, 'account_id', t.account_id, 'name', t.name,
                    'photo', coalesce(p.avatar_url, t.photo),
                    'here', s.user_id is not null) order by t.name, t.id)
             from public.channel_access d
             join public.teams t on t.id = d.team_id
             left join public.accounts p on p.id = t.account_id
             left join public.team_members s on s.team_id = t.id and s.user_id = t.account_id
            where d.channel_id = c.id and d.team_id <> me.id) end
  from public.teams me
  join public.team_members mine on mine.team_id = me.id and mine.user_id = me.account_id
  join public.channels c on c.workspace_id = me.workspace_id and c.kind in ('channel', 'dm')
  left join public.channel_access a on a.channel_id = c.id and a.team_id = me.id
  left join public.channel_state st on st.channel_id = c.id and st.team_id = me.id
  where me.kind = 'person' and me.account_id = auth.uid() and not public.agent_asks()
    and case when c.kind = 'dm' then a.team_id is not null and (c.last_seq > 0 or st.team_id is not null or c.created_by = me.id)
             else a.team_id is not null or not c.private end
  order by c.kind, lower(c.name), c.id
$$;
revoke all on function public.my_conversations() from public, anon;
grant execute on function public.my_conversations() to authenticated;

/* Read up to this message. It never moves back; what the bell held about the
   conversation is read with it. */
create function public.read_conversation(p_channel_id uuid, p_seq bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid;
begin
  if public.agent_asks() or public.user_channel_access(p_channel_id) is null then return; end if;
  select a.team_id into v_me from public.channel_access a
   join public.channels c on c.id = a.channel_id and c.kind in ('channel', 'dm')
   where a.channel_id = p_channel_id and a.team_id = public.person_of(c.workspace_id, auth.uid());
  update public.notifications n set seen_at = now() from public.events e
   where e.id = n.event_id and e.channel_id = p_channel_id and n.account_id = auth.uid() and n.seen_at is null;
  if v_me is null then return; end if;
  insert into public.channel_state (channel_id, team_id, last_read_seq)
  select p_channel_id, v_me, least(p_seq, c.last_seq) from public.channels c where c.id = p_channel_id
  on conflict (channel_id, team_id) do update
    set last_read_seq = excluded.last_read_seq, updated_at = now()
    where excluded.last_read_seq > public.channel_state.last_read_seq;
  if found then
    perform public.conversation_changed_for(auth.uid(), p_channel_id, 'update');
  end if;
end;
$$;
revoke all on function public.read_conversation(uuid, bigint) from public, anon;
grant execute on function public.read_conversation(uuid, bigint) to authenticated;

create function public.set_conversation_level(p_channel_id uuid, p_level text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid;
begin
  select a.team_id into v_me from public.channel_access a
   join public.channels c on c.id = a.channel_id and c.kind in ('channel', 'dm')
   where a.channel_id = p_channel_id and a.team_id = public.person_of(c.workspace_id, auth.uid())
     and public.user_channel_access(c.id) is not null;
  if v_me is null then
    perform public.orb_raise('NOT_FOUND', 'conversation not found or no access', jsonb_build_object('entity', 'channel'));
  end if;
  insert into public.channel_state (channel_id, team_id, level) values (p_channel_id, v_me, p_level)
  on conflict (channel_id, team_id) do update set level = excluded.level, updated_at = now();
  perform public.conversation_changed_for(auth.uid(), p_channel_id, 'insert');
end;
$$;
revoke all on function public.set_conversation_level(uuid, text) from public, anon;
grant execute on function public.set_conversation_level(uuid, text) to authenticated;

/* Only the author changes the words, and only while they may write there. */
create function public.edit_conversation_message(p_id uuid, p_body text)
returns void
language plpgsql
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(p_body, '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Message cannot be empty', jsonb_build_object('entity', 'message'));
  end if;
  update public.messages m set body = left(p_body, 4000), edited_at = now()
   where m.id = p_id and m.board_id is null and m.deleted_at is null
     and public.account_of(m.author) = auth.uid()
     and public.user_channel_access(m.channel_id) in ('post', 'manage')
     and m.body is distinct from left(p_body, 4000);
  if not found and not exists (
    select 1 from public.messages m where m.id = p_id and m.board_id is null and m.deleted_at is null
       and public.account_of(m.author) = auth.uid() and m.body = left(p_body, 4000)) then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
end;
$$;
revoke all on function public.edit_conversation_message(uuid, text) from public, anon;
grant execute on function public.edit_conversation_message(uuid, text) to authenticated;

-- ── live updates ─────────────────────────────────────────────────────────
-- 'update': something was said or read. 'insert': the list itself changed.
create function public.conversation_changed_for(
  p_account_id uuid, p_channel_id uuid, p_op text, p_message_id uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform realtime.send(
    jsonb_build_object('entity', 'conversation', 'id', p_channel_id, 'op', p_op,
                       'row', jsonb_build_object('message_id', p_message_id)),
    p_op, 'user:' || p_account_id, true);
exception when others then
  null; -- the change stands even when the send fails
end;
$$;
revoke all on function public.conversation_changed_for(uuid, uuid, text, uuid) from public, anon, authenticated;

/* An open channel tells its workspace, everything else the people in it. */
create function public.conversation_changed(p_channel_id uuid, p_op text, p_message_id uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel public.channels%rowtype;
begin
  select * into v_channel from public.channels where id = p_channel_id and kind in ('channel', 'dm');
  if v_channel.id is null then return; end if;
  if v_channel.private then
    perform public.conversation_changed_for(t.account_id, p_channel_id, p_op, p_message_id)
       from public.channel_access a
       join public.teams t on t.id = a.team_id
       join public.team_members s on s.team_id = t.id and s.user_id = t.account_id
      where a.channel_id = p_channel_id;
    return;
  end if;
  begin
    perform realtime.send(
      jsonb_build_object('entity', 'conversation', 'id', p_channel_id, 'op', p_op,
                       'row', jsonb_build_object('message_id', p_message_id)), p_op,
      'workspace:' || v_channel.workspace_id || ':' || coalesce((
        select tv.version from public.realtime_topic_versions tv
        where tv.scope = 'workspace' and tv.scope_id = v_channel.workspace_id), 1), true);
  exception when others then
    null;
  end;
end;
$$;
revoke all on function public.conversation_changed(uuid, text, uuid) from public, anon, authenticated;

create function public.rt_conversation_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.conversation_changed(coalesce(new.channel_id, old.channel_id), 'update', coalesce(new.id, old.id));
  return null;
end;
$$;
create trigger rt_conversation_message_new after insert or update on public.messages
  for each row when (new.board_id is null) execute function public.rt_conversation_message();
create trigger rt_conversation_message_gone after delete on public.messages
  for each row when (old.board_id is null) execute function public.rt_conversation_message();

create function public.rt_conversation_people()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account uuid;
begin
  perform public.conversation_changed(coalesce(new.channel_id, old.channel_id), 'insert');
  -- Whoever was taken out is not among its people any more.
  if tg_op = 'DELETE' then
    select t.account_id into v_account from public.teams t where t.id = old.team_id;
    if v_account is not null then
      perform public.conversation_changed_for(v_account, old.channel_id, 'insert');
    end if;
  end if;
  return null;
end;
$$;
create trigger rt_conversation_people after insert or update or delete on public.channel_access
  for each row execute function public.rt_conversation_people();

create function public.rt_conversation_itself()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.conversation_changed(new.id, 'insert');
  return null;
end;
$$;
create trigger rt_conversation_itself after update of name, topic, archived_at on public.channels
  for each row when (new.kind in ('channel', 'dm')) execute function public.rt_conversation_itself();
revoke all on function public.rt_conversation_message() from public, anon, authenticated;
revoke all on function public.rt_conversation_people() from public, anon, authenticated;
revoke all on function public.rt_conversation_itself() from public, anon, authenticated;

-- As in 0181, and whoever opens it has it in their list.
create or replace function public.open_dm(p_workspace_id uuid, p_people uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me     uuid := public.talker_in(p_workspace_id);
  v_people uuid[];
  v_key    text;
  v_id     uuid;
begin
  select array_agg(distinct x.id order by x.id) into v_people
    from unnest(coalesce(p_people, '{}') || v_me) x(id) where x.id is not null;
  if cardinality(v_people) not between 2 and 9 then
    perform public.orb_raise('VALIDATION', 'A direct message is for 2 to 9 people. Make a channel for more.', jsonb_build_object('entity', 'channel'));
  end if;
  v_key := array_to_string(v_people, ',');
  select c.id into v_id from public.channels c
   where c.workspace_id = p_workspace_id and c.kind = 'dm' and c.dm_key = v_key;
  -- An old one still opens when somebody has left.
  if v_id is not null then
    insert into public.channel_state (channel_id, team_id) values (v_id, v_me) on conflict do nothing;
    return v_id;
  end if;
  perform public.check_people(p_workspace_id, v_people);
  perform public.rate_limit_take('conversation_create', auth.uid());
  insert into public.channels (workspace_id, kind, private, dm_key, created_by)
  values (p_workspace_id, 'dm', true, v_key, v_me)
  on conflict (workspace_id, dm_key) where kind = 'dm' do nothing
  returning id into v_id;
  if v_id is null then
    -- Somebody else opened it at the same moment.
    select c.id into v_id from public.channels c
     where c.workspace_id = p_workspace_id and c.kind = 'dm' and c.dm_key = v_key;
    return v_id;
  end if;
  insert into public.channel_access (channel_id, team_id, access)
  select v_id, x.id, 'post' from unnest(v_people) x(id);
  return v_id;
end;
$$;
