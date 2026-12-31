-- 0181: direct messages and channels: who may read, write and change them
-- (ADR-0054, on top of ADR-0032 and ADR-0033). No screen uses this yet.
--
-- One function answers what a person may do in a conversation, and every rule
-- on messages, files and channels asks it. So private talk is closed there,
-- once: to people who are not in it, workspace owners included, and to agents.

-- ── the tables ───────────────────────────────────────────────────────────
alter table public.channels
  add column private boolean not null default false,
  add column topic text not null default '',
  add column created_by uuid references public.teams(id) on delete set null,
  add constraint channels_named check (kind <> 'channel' or char_length(btrim(name)) between 1 and 60),
  add constraint channels_topic check (char_length(topic) <= 250),
  add constraint channels_dm_people check (kind <> 'dm' or dm_key is not null),
  -- A direct message is always private; a board's talk follows its board.
  add constraint channels_private check (case kind when 'dm' then private when 'channel' then true else not private end);

-- Two open channels of one name would be mixed up. A private one may repeat a
-- name: "taken" would tell that it exists.
create unique index channels_open_name on public.channels (workspace_id, lower(name))
  where kind = 'channel' and not private and archived_at is null;
create index channels_created_by_idx on public.channels (created_by) where created_by is not null;

alter table public.channel_access add column added_at timestamptz not null default now();

alter table public.messages drop constraint messages_deleted_as_check;
alter table public.messages add constraint messages_deleted_as_check
  check (deleted_as in ('author', 'owner', 'admin', 'team_admin', 'channel_manager'));

-- ── who may do what ──────────────────────────────────────────────────────
/* Whether an agent is asking. The tool dispatcher marks its transaction (0164,
   0166); a press in an agent's panel is a person, but the agent sees the answer. */
create function public.agent_asks()
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(current_setting('orbit.agent', true), '') = 'true'
      or coalesce(current_setting('orbit.panel', true), '') = 'true'
      or coalesce(current_setting('orbit.connection_id', true), '') <> ''
$$;
revoke all on function public.agent_asks() from public, anon;
grant execute on function public.agent_asks() to authenticated, service_role;

/* What an account may do in a conversation: 'read', 'post', 'manage' or, when
   it may not even know of it, null.
     card, board  as the board says
     dm           the people in it; only read when one of them is left
     channel      as given to the person; an open one is read by every member;
                  an archived one is only read
   Channels and direct messages are closed to agents, and to everybody who is
   not in the workspace now. */
create or replace function public.channel_access_of(p_channel_id uuid, p_account_id uuid)
returns text
language sql
stable security definer
set search_path = public
as $$
  select case
    when c.kind = 'card' then
      case when public.account_board_access(c.board_id, p_account_id) is not null
           then 'post' end
    when c.kind = 'board' then
      case public.account_board_access(c.board_id, p_account_id)
        when 'edit' then 'post'
        when 'view' then 'read'
      end
    when public.agent_asks() then null
    else (
      select case
        when c.kind = 'dm' then
          case when mine.access is null then null
               when (select count(*)
                       from public.channel_access a
                       join public.teams t on t.id = a.team_id
                       join public.team_members s on s.team_id = t.id and s.user_id = t.account_id
                      where a.channel_id = c.id) > 1 then 'post'
               else 'read' end
        when mine.access is null then case when not c.private then 'read' end
        when c.archived_at is not null then 'read'
        else mine.access
      end
      from public.teams me
      join public.team_members s on s.team_id = me.id and s.user_id = me.account_id
      left join public.channel_access mine on mine.channel_id = c.id and mine.team_id = me.id
      where me.workspace_id = c.workspace_id and me.kind = 'person' and me.account_id = p_account_id
    )
  end
  from public.channels c
  where c.id = p_channel_id
$$;

/* The caller as a person of this workspace. Refuses everybody else, and agents. */
create function public.talker_in(p_workspace_id uuid)
returns uuid
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_me uuid;
begin
  if not public.agent_asks() and public.user_workspace_role(p_workspace_id) is not null then
    v_me := public.person_of(p_workspace_id, auth.uid());
  end if;
  if v_me is null then
    perform public.orb_raise('NOT_FOUND', 'workspace not found or no access', jsonb_build_object('entity', 'workspace'));
  end if;
  return v_me;
end;
$$;

/* All of these are people of this workspace now; anything else is refused. */
create function public.check_people(p_workspace_id uuid, p_people uuid[])
returns void
language plpgsql
stable security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from unnest(p_people) x(id)
    where not exists (
      select 1 from public.teams t
      join public.team_members s on s.team_id = t.id and s.user_id = t.account_id
      where t.id = x.id and t.kind = 'person' and t.workspace_id = p_workspace_id)
  ) then
    perform public.orb_raise('NOT_FOUND', 'not everybody is a person in this workspace', jsonb_build_object('entity', 'person'));
  end if;
end;
$$;

-- ── opening them ─────────────────────────────────────────────────────────
insert into public.rate_limits (limit_name, window_kind, subject_kind, entity, max_count) values
  ('conversation_create', 'minute', 'person', 'conversation', 10),
  ('conversation_create', 'day',    'person', 'conversation', 200);

/* The direct message of exactly these people and the caller: the one there is,
   or a new one. Its people never change, so nobody added later reads what was
   said before. */
create function public.open_dm(p_workspace_id uuid, p_people uuid[])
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

create function public.create_channel(p_workspace_id uuid, p_name text, p_private boolean default false, p_topic text default '', p_people uuid[] default '{}')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me   uuid := public.talker_in(p_workspace_id);
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:][:space:]]+', ' ', 'g'));
  v_id   uuid;
begin
  if char_length(v_name) not between 1 and 60 then
    perform public.orb_raise('VALIDATION', 'A channel needs a name of up to 60 characters', jsonb_build_object('entity', 'channel'));
  end if;
  if char_length(coalesce(p_topic, '')) > 250 then
    perform public.orb_raise('VALIDATION', 'A topic has up to 250 characters', jsonb_build_object('entity', 'channel'));
  end if;
  perform public.check_people(p_workspace_id, coalesce(p_people, '{}'));
  perform public.rate_limit_take('conversation_create', auth.uid());
  begin
    insert into public.channels (workspace_id, kind, name, topic, private, created_by)
    values (p_workspace_id, 'channel', v_name, btrim(coalesce(p_topic, '')), coalesce(p_private, false), v_me)
    returning id into v_id;
  exception when unique_violation then
    perform public.orb_raise('CONFLICT', 'There is already a channel with this name', jsonb_build_object('entity', 'channel'));
  end;
  insert into public.channel_access (channel_id, team_id, access)
  select v_id, x.id, case when x.id = v_me then 'manage' else 'post' end
    from (select distinct unnest(coalesce(p_people, '{}') || v_me) as id) x where x.id is not null;
  return v_id;
end;
$$;

-- ── changing a channel ───────────────────────────────────────────────────
/* The channel, locked, for a caller who may know of it; not found otherwise.
   A direct message is not one: its people and name do not change. */
create function public.channel_for_change(p_channel_id uuid)
returns public.channels
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel public.channels%rowtype;
begin
  select * into v_channel from public.channels where id = p_channel_id and kind = 'channel' for update;
  if v_channel.id is null or public.user_channel_access(p_channel_id) is null then
    perform public.orb_raise('NOT_FOUND', 'channel not found or no access', jsonb_build_object('entity', 'channel'));
  end if;
  return v_channel;
end;
$$;

/* Managers of a channel, and the owners and admins of the workspace for an open
   one. A private channel is its managers' alone. */
create function public.manages_channel(p_channel public.channels)
returns boolean
language sql
stable security definer
set search_path = public
as $$
  select exists (
      select 1 from public.channel_access a
      where a.channel_id = p_channel.id and a.access = 'manage'
        and a.team_id = public.person_of(p_channel.workspace_id, auth.uid()))
    or (not p_channel.private
        and coalesce(public.user_workspace_role(p_channel.workspace_id) in ('owner', 'admin'), false))
$$;

/* What is not given stays. Whether a channel is private is settled when it is
   made: opening it later would show old talk to people it was hidden from. */
create function public.update_channel(p_channel_id uuid, p_name text default null, p_topic text default null, p_archived boolean default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel public.channels := public.channel_for_change(p_channel_id);
  v_name    text := btrim(regexp_replace(coalesce(p_name, v_channel.name), '[[:cntrl:][:space:]]+', ' ', 'g'));
begin
  if not public.manages_channel(v_channel) then
    perform public.orb_raise('FORBIDDEN', 'Only a manager of this channel can change it', jsonb_build_object('entity', 'channel'));
  end if;
  if char_length(v_name) not between 1 and 60 or char_length(coalesce(p_topic, '')) > 250 then
    perform public.orb_raise('VALIDATION', 'A name has 1 to 60 characters, a topic up to 250', jsonb_build_object('entity', 'channel'));
  end if;
  begin
    update public.channels
       set name = v_name,
           topic = btrim(coalesce(p_topic, topic)),
           archived_at = case when p_archived is null then archived_at
                              when p_archived then coalesce(archived_at, now()) end
     where id = p_channel_id;
  exception when unique_violation then
    perform public.orb_raise('CONFLICT', 'There is already a channel with this name', jsonb_build_object('entity', 'channel'));
  end;
end;
$$;

/* Joining an open channel. One that nobody manages gets its manager back. */
create function public.join_channel(p_channel_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel public.channels := public.channel_for_change(p_channel_id);
begin
  if v_channel.archived_at is not null then
    perform public.orb_raise('READ_ONLY', 'This channel is archived', jsonb_build_object('entity', 'channel'));
  end if;
  -- Known to the caller and private: they are in it already.
  if v_channel.private then return; end if;
  insert into public.channel_access (channel_id, team_id, access)
  values (p_channel_id, public.person_of(v_channel.workspace_id, auth.uid()),
          case when exists (select 1 from public.channel_access a
                             where a.channel_id = p_channel_id and a.access = 'manage')
               then 'post' else 'manage' end)
  on conflict do nothing;
end;
$$;

/* Adds a person, changes what they may do, or (null) takes them out.
     yourself    may always leave
     open        anybody in it may add people
     otherwise   managers only */
create function public.set_channel_person(p_channel_id uuid, p_person uuid, p_access text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel public.channels := public.channel_for_change(p_channel_id);
  v_me      uuid := public.person_of(v_channel.workspace_id, auth.uid());
  v_manages boolean := public.manages_channel(v_channel);
  v_in      boolean;
begin
  if p_access is not null and p_access not in ('post', 'manage') then
    perform public.orb_raise('VALIDATION', 'access is post or manage', jsonb_build_object('entity', 'channel'));
  end if;
  if p_access is null and (p_person = v_me or v_manages) then
    delete from public.channel_access where channel_id = p_channel_id and team_id = p_person;
    return;
  end if;
  if v_channel.archived_at is not null then
    perform public.orb_raise('READ_ONLY', 'This channel is archived', jsonb_build_object('entity', 'channel'));
  end if;
  select exists (select 1 from public.channel_access a
                  where a.channel_id = p_channel_id and a.team_id = v_me) into v_in;
  if not v_manages and not (v_in and not v_channel.private and p_access is not distinct from 'post') then
    perform public.orb_raise('FORBIDDEN', 'Only a manager of this channel can do this', jsonb_build_object('entity', 'channel'));
  end if;
  perform public.check_people(v_channel.workspace_id, array[p_person]);
  insert into public.channel_access (channel_id, team_id, access)
  values (p_channel_id, p_person, p_access)
  on conflict (channel_id, team_id) do update set access = excluded.access
    -- Adding somebody who is there already never lowers them.
    where v_manages;
end;
$$;

/* A channel that lost its last manager gets the person who is in it longest.
   A private one that nobody is in any more is archived: nobody can read it. */
create function public.keep_channel_managed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next uuid;
begin
  if old.access <> 'manage' and exists (select 1 from public.channel_access where channel_id = old.channel_id) then
    return null;
  end if;
  -- Gone with its workspace: nothing to keep.
  if not exists (select 1 from public.channels where id = old.channel_id and kind = 'channel')
     or exists (select 1 from public.channel_access where channel_id = old.channel_id and access = 'manage') then
    return null;
  end if;
  select a.team_id into v_next from public.channel_access a
   where a.channel_id = old.channel_id
   -- Whoever just stepped down is asked last.
   order by a.team_id = old.team_id, a.added_at, a.team_id limit 1;
  if v_next is not null then
    update public.channel_access set access = 'manage' where channel_id = old.channel_id and team_id = v_next;
  else
    update public.channels set archived_at = coalesce(archived_at, now()) where id = old.channel_id and private;
  end if;
  return null;
end;
$$;
create trigger channel_access_managed
  after delete or update of access on public.channel_access
  for each row execute function public.keep_channel_managed();

-- ── writing in them ──────────────────────────────────────────────────────
-- As in 0174, with two differences for talk without a board: it is told what
-- it is, and nothing about it goes into the history of a board or workspace.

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


/* Who may delete: the author; the managers of a channel, and for an open one
   the owners and admins. In a direct message only the author. */

CREATE OR REPLACE FUNCTION public.delete_message(p_id uuid, p_entity text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_row  public.messages%rowtype;
  v_ws_role text;
  v_role text;
  v_team uuid;
  v_channel public.channels%rowtype;
begin
  select * into v_row from public.messages m
  where m.id = p_id and m.deleted_at is null
    and (m.card_id is not null) = (p_entity = 'comment')
  for update;
  if found then
    v_ws_role := public.user_workspace_role(v_row.workspace_id);
    if v_row.board_id is null and public.user_channel_access(v_row.channel_id) is null then
      v_role := null;
    elsif public.account_of(v_row.author) = auth.uid() then
      v_role := 'author';
    elsif v_row.board_id is null then
      select * into v_channel from public.channels c where c.id = v_row.channel_id;
      if v_channel.kind = 'channel' and public.manages_channel(v_channel) then
        v_role := case when exists (
          select 1 from public.channel_access a
          where a.channel_id = v_channel.id and a.access = 'manage'
            and a.team_id = public.person_of(v_row.workspace_id, auth.uid()))
          then 'channel_manager' else v_ws_role end;
      end if;
    elsif v_ws_role in ('owner', 'admin') then
      v_role := v_ws_role;
    else
      select g.team_id into v_team
      from public.board_access g
      join public.team_members tm
        on tm.team_id = g.team_id and tm.user_id = auth.uid() and tm.role = 'admin'
      where g.board_id = v_row.board_id and g.access = 'edit'
      order by g.team_id
      limit 1;
      if v_team is not null then
        v_role := 'team_admin';
      end if;
    end if;
  end if;
  if v_role is null then
    perform public.orb_raise('NOT_FOUND', p_entity || ' not found or no access', jsonb_build_object('entity', p_entity));
  end if;

  update public.messages
  set deleted_at = now(),
      deleted_by = public.person_of(v_row.workspace_id, auth.uid()),
      deleted_as = v_role,
      deleted_as_team_id = v_team
  where id = p_id;
  return jsonb_build_object('deleted', true, 'deleted_as', v_role);
end;
$function$;


-- The same ceiling for every message that is not a comment.
drop trigger rate_limit_board_messages on public.messages;
create trigger rate_limit_board_messages after insert on public.messages
  for each row when (new.card_id is null) execute function public.rate_limit_person('message_create');

-- ── what must not leave them ─────────────────────────────────────────────
-- A tag named in private talk used to try to write a piece of the message into
-- the workspace's history. Only an unrelated rule of the table stopped it.
drop trigger messages_tag_mentions on public.messages;
create trigger messages_tag_mentions after insert or update of body on public.messages
  for each row when (new.board_id is not null) execute function public.log_tag_mentions_from_body();

-- Merging tags still renames them everywhere, but no longer tells an owner how
-- many private messages name one.

CREATE OR REPLACE FUNCTION public.mcp_retarget_tag_references(p_workspace_id uuid, p_source_tag_id uuid, p_target_tag_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_messages int;
  v_comments int;
  v_descriptions int;
begin
  -- The guard, against the CALLER's claims (auth.uid() reads the JWT,
  -- not the definer's role): the same owners/admins tier the source-tag
  -- delete just enforced. A merge that failed its delete never reaches
  -- this function; a caller who is not an owner/admin of the workspace
  -- must not be able to rewrite other members' text at all.
  if public.user_workspace_role(p_workspace_id) not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Fail-closed: the target must exist in THIS workspace (the source is
  -- already gone by the time the merge calls — its rows were the ones
  -- just deleted).
  if not exists (
    select 1 from public.tags t
    where t.id = p_target_tag_id and t.workspace_id = p_workspace_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag'));
  end if;

  update public.messages
  set body = replace(body, '](tag:' || p_source_tag_id::text || ')', '](tag:' || p_target_tag_id::text || ')')
  where deleted_at is null and card_id is null and board_id is not null
    and workspace_id = p_workspace_id
    and position('](tag:' || p_source_tag_id::text || ')' in body) > 0;
  get diagnostics v_messages = row_count;

  update public.messages
  set body = replace(body, '](tag:' || p_source_tag_id::text || ')', '](tag:' || p_target_tag_id::text || ')')
  where deleted_at is null and board_id is null
    and workspace_id = p_workspace_id
    and position('](tag:' || p_source_tag_id::text || ')' in body) > 0;

  update public.messages
  set body = replace(body, '](tag:' || p_source_tag_id::text || ')', '](tag:' || p_target_tag_id::text || ')')
  where deleted_at is null and card_id is not null
    and workspace_id = p_workspace_id
    and position('](tag:' || p_source_tag_id::text || ')' in body) > 0;
  get diagnostics v_comments = row_count;

  update public.cards
  set description = replace(description, '](tag:' || p_source_tag_id::text || ')', '](tag:' || p_target_tag_id::text || ')')
  where board_id in (select b.id from public.boards b
                     where b.workspace_id = p_workspace_id)
    and position('](tag:' || p_source_tag_id::text || ')' in description) > 0;
  get diagnostics v_descriptions = row_count;

  return jsonb_build_object(
    'messages', v_messages,
    'comments', v_comments,
    'descriptions', v_descriptions);
end;
$function$;


-- An author who has left a private conversation is out of it, deleting included.
drop policy messages_delete_own on public.messages;
create policy messages_delete_own on public.messages for delete to authenticated
  using (public.account_of(author) = auth.uid()
         and (board_id is not null or public.user_channel_access(channel_id) is not null));

-- Every permission an agent has for files is about boards and cards. Without
-- this a private conversation counted as a comment.

CREATE OR REPLACE FUNCTION public.mcp_may_file(p_channel channels, p_on_card boolean, p_scope uuid[], p_ws_ops jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select p_channel.kind in ('board', 'card')
     and public.mcp_scope_ok(p_scope, p_channel.workspace_id)
     and public.mcp_op_ok(p_ws_ops,
           case when p_on_card then 'update_card'
                when p_channel.kind = 'board' then 'post_board_message'
                else 'add_comment' end, p_channel.workspace_id)
$function$;


-- ── files in them ────────────────────────────────────────────────────────
-- As in 0178; `channel_id` names a channel or direct message.

CREATE OR REPLACE FUNCTION public.start_file_as(p_user_id uuid, p_arg jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_card    uuid := nullif(p_arg->>'card_id', '')::uuid;
  v_board   uuid := nullif(p_arg->>'board_id', '')::uuid;
  v_room    uuid := nullif(p_arg->>'channel_id', '')::uuid;
  v_on_card boolean := coalesce((p_arg->>'on_card')::boolean, false);
  v_mime    text := lower(coalesce(p_arg->>'mime', ''));
  v_size    bigint := coalesce((p_arg->>'size')::bigint, 0);
  v_name    text := left(btrim(regexp_replace(coalesce(p_arg->>'name', ''), '[[:cntrl:][:space:]\[\]()\\]+', ' ', 'g')), 120);
  v_channel public.channels%rowtype;
  v_access  text;
  v_id      uuid;
begin
  select * into v_channel from public.channels c
   where case when v_room is not null then c.id = v_room and c.kind in ('channel', 'dm')
              when v_card is not null then c.kind = 'card' and c.card_id = v_card
              else c.kind = 'board' and c.board_id = v_board end;
  v_access := public.channel_access_of(v_channel.id, p_user_id);
  if v_access is null then
    perform public.orb_raise('NOT_FOUND', 'card, board or conversation not found, or no access',
      jsonb_build_object('entity', case when v_room is null then 'card' else 'channel' end));
  end if;
  if v_access = 'read'
     or (v_on_card and public.account_board_access(v_channel.board_id, p_user_id) is distinct from 'edit') then
    perform public.orb_raise('READ_ONLY', 'read-only: you cannot add files here', jsonb_build_object('entity', 'board'));
  end if;
  if v_on_card and (v_card is null or v_room is not null) then
    perform public.orb_raise('VALIDATION', 'on_card needs card_id', jsonb_build_object('entity', 'file'));
  end if;
  if v_name = '' then
    perform public.orb_raise('VALIDATION', 'A file needs a name', jsonb_build_object('entity', 'file'));
  end if;
  if not exists (select 1 from storage.buckets b where b.id = 'files' and v_mime = any (b.allowed_mime_types)) then
    perform public.orb_raise('VALIDATION', 'Only images, PDFs, videos and audio can be added', jsonb_build_object('entity', 'file'));
  end if;
  if v_size <= 0 or v_size > (case when v_mime ~ '^(video|audio)/' then 25 else 10 end) * 1024 * 1024 then
    perform public.orb_raise('VALIDATION', 'Too large: 10 MB for images and PDFs, 25 MB for video and audio', jsonb_build_object('entity', 'file'));
  end if;
  -- One at a time per workspace, or two at once would both see the last space.
  perform pg_advisory_xact_lock(hashtextextended('files:' || v_channel.workspace_id, 0));
  if (select coalesce(sum(f.size), 0) + v_size
        from public.files f join public.channels c on c.id = f.channel_id
       where c.workspace_id = v_channel.workspace_id) > 300 * 1024 * 1024
     or (select coalesce(sum(f.size), 0) + v_size from public.files f) > 900 * 1024 * 1024 then
    perform public.orb_raise('VALIDATION', 'No space left for files in this workspace. Remove some first.', jsonb_build_object('entity', 'file'));
  end if;
  insert into public.files (channel_id, on_card, uploader, name, mime, size, width, height)
  values (v_channel.id, v_on_card, public.person_of(v_channel.workspace_id, p_user_id), v_name, v_mime, v_size,
          nullif(p_arg->>'width', '')::int, nullif(p_arg->>'height', '')::int)
  returning id into v_id;
  return v_id;
end;
$function$;


-- ── who may call these ───────────────────────────────────────────────────
revoke all on function public.talker_in(uuid) from public, anon, authenticated;
revoke all on function public.check_people(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.channel_for_change(uuid) from public, anon, authenticated;
revoke all on function public.manages_channel(public.channels) from public, anon, authenticated;
revoke all on function public.keep_channel_managed() from public, anon, authenticated;
revoke all on function public.open_dm(uuid, uuid[]) from public, anon;
revoke all on function public.create_channel(uuid, text, boolean, text, uuid[]) from public, anon;
revoke all on function public.update_channel(uuid, text, text, boolean) from public, anon;
revoke all on function public.join_channel(uuid) from public, anon;
revoke all on function public.set_channel_person(uuid, uuid, text) from public, anon;
grant execute on function public.open_dm(uuid, uuid[]) to authenticated;
grant execute on function public.create_channel(uuid, text, boolean, text, uuid[]) to authenticated;
grant execute on function public.update_channel(uuid, text, text, boolean) to authenticated;
grant execute on function public.join_channel(uuid) to authenticated;
grant execute on function public.set_channel_person(uuid, uuid, text) to authenticated;
