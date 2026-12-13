-- 0144: every conversation is a channel (card #340, ADR-0032; stage 1
-- slice 5 of the redesign).
--
-- Card comments and board chat become messages in channels. Board and
-- card channels exist with their board and card and take their access
-- from the board. `channel` and `dm` are in the schema and answer "no
-- access" until their screens exist. Authors are person teams. Read
-- position and notification level live in channel_state.
--
-- Message ids are kept: links, history and notifications refer to them.
--
-- expand-contract: the five conversation tables are replaced in one step,
-- after their rows are copied; breaking steps are fine before the release.

-- ---------------------------------------------------------------------
-- Tables.
-- ---------------------------------------------------------------------

create table public.channels (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind         text not null check (kind in ('board', 'card', 'channel', 'dm')),
  board_id     uuid references public.boards (id) on delete cascade,
  card_id      uuid references public.cards (id) on delete cascade,
  name         text,
  dm_key       text,
  last_seq     bigint not null default 0,
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  constraint channels_place check (
    case kind
      when 'board' then board_id is not null and card_id is null
      when 'card' then board_id is not null and card_id is not null
      else board_id is null and card_id is null
    end)
);

create unique index channels_board_key on public.channels (board_id) where kind = 'board';
create unique index channels_card_key on public.channels (card_id) where kind = 'card';
create unique index channels_dm_key on public.channels (workspace_id, dm_key) where kind = 'dm';
create index channels_workspace_idx on public.channels (workspace_id);

create table public.channel_access (
  channel_id uuid not null references public.channels (id) on delete cascade,
  team_id    uuid not null references public.teams (id) on delete cascade,
  access     text not null check (access in ('read', 'post', 'manage')),
  primary key (channel_id, team_id)
);
create index channel_access_team_idx on public.channel_access (team_id);

create table public.channel_state (
  channel_id    uuid not null references public.channels (id) on delete cascade,
  team_id       uuid not null references public.teams (id) on delete cascade,
  level         text check (level in ('all', 'mentions_team', 'direct', 'none')),
  last_read_seq bigint not null default 0,
  updated_at    timestamptz not null default now(),
  primary key (channel_id, team_id)
);
create index channel_state_team_idx on public.channel_state (team_id);

-- workspace_id, board_id and card_id repeat the channel's place: row
-- reads, search and live updates are scoped by them. A trigger writes
-- them; nothing else may.
create table public.messages (
  id                 uuid primary key default gen_random_uuid(),
  channel_id         uuid not null references public.channels (id) on delete cascade,
  workspace_id       uuid not null references public.workspaces (id) on delete cascade,
  board_id           uuid references public.boards (id) on delete cascade,
  card_id            uuid references public.cards (id) on delete cascade,
  author             uuid not null references public.teams (id),
  reply_to           uuid references public.messages (id) on delete set null,
  body               text not null check (char_length(body) between 1 and 4000),
  seq                bigint not null,
  client_op          uuid,
  agent              boolean not null default false,
  created_at         timestamptz not null default now(),
  edited_at          timestamptz,
  deleted_at         timestamptz,
  deleted_by         uuid references public.teams (id) on delete set null,
  deleted_as         text check (deleted_as in ('author', 'owner', 'admin', 'team_admin')),
  deleted_as_team_id uuid references public.teams (id) on delete set null
);

-- ---------------------------------------------------------------------
-- Data move. The new tables have no triggers yet: copying is not a
-- change anyone made.
-- ---------------------------------------------------------------------

-- People the conversations name who never got a person team.
alter table public.teams disable trigger user;
insert into public.teams (workspace_id, kind, account_id, name, photo)
select r.workspace_id, 'person', p.id,
       left(coalesce(nullif(btrim(p.display_name), ''),
                     nullif(split_part(p.email, '@', 1), ''),
                     'Member'), 60),
       p.avatar_url
from (
  select b.workspace_id, x.account_id
  from (
    select cm.card_id, null::uuid as board_id, a.account_id
      from public.card_comments cm
      cross join lateral (values (cm.user_id), (cm.deleted_by)) as a(account_id)
    union
    select null, m.board_id, a.account_id
      from public.board_messages m
      cross join lateral (values (m.user_id), (m.deleted_by)) as a(account_id)
  ) x
  left join public.cards c on c.id = x.card_id
  join public.boards b on b.id = coalesce(c.board_id, x.board_id)
) r
join public.profiles p on p.id = r.account_id
on conflict (workspace_id, account_id)
  where kind = 'person' and account_id is not null
do nothing;
alter table public.teams enable trigger user;

insert into public.channels (workspace_id, kind, board_id, created_at)
select b.workspace_id, 'board', b.id, b.created_at from public.boards b;

insert into public.channels (workspace_id, kind, board_id, card_id, created_at)
select b.workspace_id, 'card', b.id, c.id, c.created_at
from public.cards c join public.boards b on b.id = c.board_id;

insert into public.messages (
  id, channel_id, workspace_id, board_id, card_id, author, body, seq,
  client_op, agent, created_at, edited_at, deleted_at, deleted_by,
  deleted_as, deleted_as_team_id)
select cm.id, ch.id, ch.workspace_id, ch.board_id, ch.card_id,
       public.person_of(ch.workspace_id, cm.user_id), cm.body, cm.seq,
       cm.client_op, cm.agent, cm.created_at, cm.edited_at, cm.deleted_at,
       public.person_of(ch.workspace_id, cm.deleted_by),
       cm.deleted_as, cm.deleted_as_team_id
from public.card_comments cm
join public.channels ch on ch.kind = 'card' and ch.card_id = cm.card_id;

insert into public.messages (
  id, channel_id, workspace_id, board_id, card_id, author, body, seq,
  client_op, agent, created_at, edited_at, deleted_at, deleted_by,
  deleted_as, deleted_as_team_id)
select m.id, ch.id, ch.workspace_id, ch.board_id, null,
       public.person_of(ch.workspace_id, m.user_id), m.body, m.seq,
       m.client_op, m.agent, m.created_at, m.edited_at, m.deleted_at,
       public.person_of(ch.workspace_id, m.deleted_by),
       m.deleted_as, m.deleted_as_team_id
from public.board_messages m
join public.channels ch on ch.kind = 'board' and ch.board_id = m.board_id;

create index messages_channel_seq_idx on public.messages (channel_id, seq);
create index messages_card_seq_idx on public.messages (card_id, seq) where card_id is not null;
create index messages_board_chat_idx on public.messages (board_id, seq) where card_id is null;
create index messages_board_idx on public.messages (board_id);
create index messages_workspace_idx on public.messages (workspace_id);
create index messages_author_idx on public.messages (author);
create index messages_body_trgm_idx on public.messages using gin (body public.gin_trgm_ops);
create unique index messages_client_op_key on public.messages (client_op)
  where client_op is not null;

update public.channels ch
   set last_seq = x.last
  from (
    select s.id, max(s.last) as last
    from (
      select m.channel_id as id, m.seq as last from public.messages m
      union all
      select c.id, q.last from public.chat_seq q
      join public.channels c
        on (q.kind = 'board_message' and c.kind = 'board' and c.board_id = q.scope)
        or (q.kind = 'card_comment' and c.kind = 'card' and c.card_id = q.scope)
    ) s
    group by s.id
  ) x
 where x.id = ch.id;

insert into public.channel_state (channel_id, team_id, level, updated_at)
select ch.id, public.person_of(ch.workspace_id, cp.user_id), cp.level, cp.updated_at
from public.chat_prefs cp
join public.channels ch
  on (cp.scope_type = 'board' and ch.kind = 'board' and ch.board_id = cp.scope_id)
  or (cp.scope_type = 'card' and ch.kind = 'card' and ch.card_id = cp.scope_id)
where public.person_of(ch.workspace_id, cp.user_id) is not null;

-- A read time becomes the last message sent up to it. Milliseconds, the
-- precision the browser stamped.
insert into public.channel_state (channel_id, team_id, last_read_seq, updated_at)
select ch.id, public.person_of(ch.workspace_id, cs.user_id),
       coalesce((select max(m.seq) from public.messages m
                  where m.channel_id = ch.id
                    and date_trunc('milliseconds', m.created_at) <= cs.seen_at), 0),
       cs.seen_at
from public.chat_seen cs
join public.channels ch
  on (cs.scope_type = 'board' and ch.kind = 'board' and ch.board_id = cs.scope_id)
  or (cs.scope_type = 'card' and ch.kind = 'card' and ch.card_id = cs.scope_id)
where public.person_of(ch.workspace_id, cs.user_id) is not null
on conflict (channel_id, team_id)
do update set last_read_seq = excluded.last_read_seq;

drop table public.card_comments;
drop table public.board_messages;
drop table public.chat_seq;
drop table public.chat_prefs;
drop table public.chat_seen;

-- Deletes carry the old row, so a filtered subscription hears them.
alter table public.messages replica identity full;
alter publication supabase_realtime add table public.messages;

drop trigger chat_seq_board_cleanup on public.boards;
drop trigger chat_seq_card_cleanup on public.cards;
drop function public.chat_seq_board_cleanup();
drop function public.chat_seq_card_cleanup();
drop function public.allocate_chat_seq(text, uuid);
drop function public.set_board_messages_workspace();
drop function public.set_card_comments_workspace();
drop function public.guard_comment_retired_board();
drop function public.rt_board_broadcast_comment();
drop function public.rt_board_broadcast_message();

-- ---------------------------------------------------------------------
-- Who may do what in a channel. Messages, search, notifications and
-- read state all ask these.
-- ---------------------------------------------------------------------

create function public.channel_access_of(p_channel_id uuid, p_account_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case c.kind
    when 'card' then
      case when public.account_board_access(c.board_id, p_account_id) is not null
           then 'post' end
    when 'board' then
      case public.account_board_access(c.board_id, p_account_id)
        when 'edit' then 'post'
        when 'view' then 'read'
      end
  end
  from public.channels c
  where c.id = p_channel_id
$$;
revoke all on function public.channel_access_of(uuid, uuid) from public, anon, authenticated;

create function public.user_channel_access(p_channel_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select public.channel_access_of(p_channel_id, auth.uid())
$$;
revoke all on function public.user_channel_access(uuid) from public, anon;
grant execute on function public.user_channel_access(uuid) to authenticated, service_role;

alter table public.channels enable row level security;
alter table public.channel_access enable row level security;
alter table public.channel_state enable row level security;
alter table public.messages enable row level security;

revoke insert, update, delete on public.channels, public.channel_access, public.channel_state
  from anon, authenticated;
revoke insert, update on public.messages from anon, authenticated;
grant update (body, edited_at) on public.messages to authenticated;

create policy channels_select on public.channels
  for select to authenticated using (public.user_channel_access(id) is not null);
create policy channel_access_select on public.channel_access
  for select to authenticated using (public.user_channel_access(channel_id) is not null);
create policy channel_state_select_own on public.channel_state
  for select to authenticated using (public.account_of(team_id) = auth.uid());

-- Sending goes through post_message; there is no insert policy.
create policy messages_select on public.messages
  for select to authenticated using (public.user_channel_access(channel_id) is not null);
create policy messages_update_own on public.messages
  for update to authenticated
  using (public.account_of(author) = auth.uid()
         and public.user_channel_access(channel_id) is not null)
  with check (public.account_of(author) = auth.uid()
              and public.user_channel_access(channel_id) is not null);
create policy messages_delete_own on public.messages
  for delete to authenticated using (public.account_of(author) = auth.uid());

-- ---------------------------------------------------------------------
-- Channels exist with their board and card.
-- ---------------------------------------------------------------------

create function public.open_board_channel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.channels (workspace_id, kind, board_id)
  values (new.workspace_id, 'board', new.id);
  return null;
end;
$$;

create function public.open_card_channel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.channels (workspace_id, kind, board_id, card_id)
  select b.workspace_id, 'card', b.id, new.id
  from public.boards b where b.id = new.board_id;
  return null;
end;
$$;

create trigger boards_open_channel
  after insert on public.boards
  for each row execute function public.open_board_channel();
create trigger cards_open_channel
  after insert on public.cards
  for each row execute function public.open_card_channel();

-- ---------------------------------------------------------------------
-- One set of message triggers. Name order matters: the place is written
-- before the guards and the person stamp read it, and the board revision
-- is bumped before the broadcast reads it.
-- ---------------------------------------------------------------------

create function public.set_message_place()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.channel_id is distinct from old.channel_id then
    raise exception 'messages.channel_id cannot change'
      using errcode = 'insufficient_privilege';
  end if;
  select c.workspace_id, c.board_id, c.card_id
    into new.workspace_id, new.board_id, new.card_id
  from public.channels c
  where c.id = new.channel_id;
  return new;
end;
$$;

create or replace function public.guard_message_retired_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on'
     or pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if exists (select 1 from public.boards b
             where b.id = (case when tg_op = 'DELETE' then old.board_id else new.board_id end)
               and b.retired_at is not null) then
    raise exception 'this board is retired — revive it first';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- The live wire keeps its two entities and its account author.
create function public.rt_board_broadcast_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board  uuid;
  v_card   uuid;
  v_rev    bigint;
  v_topic  text;
  v_op     text;
  v_row    jsonb;
begin
  v_board := coalesce(new.board_id, old.board_id);
  v_card := coalesce(new.card_id, old.card_id);

  if v_board is null
     or not exists (select 1 from public.boards b where b.id = v_board) then
    return null;
  end if;

  select br.revision into v_rev
  from public.board_revisions br
  where br.board_id = v_board;
  if v_rev is null then
    return null;
  end if;

  select 'board:' || v_board || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'board' and tv.scope_id = v_board
  ), 1)
  into v_topic;

  if tg_op = 'DELETE' then
    v_op := 'delete';
  elsif new.deleted_at is not null and old.deleted_at is null then
    v_op := 'delete';
  elsif new.deleted_at is not null then
    return null;
  else
    v_op := lower(tg_op);
    v_row := jsonb_build_object(
      'id',           new.id,
      'board_id',     new.board_id,
      'workspace_id', new.workspace_id,
      'user_id',      public.account_of(new.author),
      'body',         new.body,
      'seq',          new.seq,
      'client_op',    new.client_op,
      'agent',        new.agent,
      'edited_at',    new.edited_at,
      'created_at',   new.created_at
    ) || case when v_card is null then '{}'::jsonb
              else jsonb_build_object('card_id', v_card) end;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', case when v_card is null then 'board_message' else 'card_comment' end,
                         'id', coalesce(new.id, old.id),
                         'op', v_op, 'rev', v_rev)
        || case when v_row is null then '{}'::jsonb
                else jsonb_build_object('row', v_row) end,
      v_op, v_topic, true);
  exception when others then
    null; -- the write stands even when the send fails
  end;

  return null;
end;
$$;
revoke all on function public.rt_board_broadcast_message() from public, anon, authenticated;

create trigger messages_agent
  before insert on public.messages
  for each row execute function public.orbit_mark_agent_origin();
create trigger messages_place
  before insert or update on public.messages
  for each row execute function public.set_message_place();
create trigger messages_retired_board_guard
  before insert or update or delete on public.messages
  for each row execute function public.guard_message_retired_board();
create trigger messages_stamp_person
  before insert or update of author, deleted_by on public.messages
  for each row execute function public.stamp_person('author', 'deleted_by');
create trigger board_revisions_messages
  after insert or update or delete on public.messages
  for each row execute function public.bump_board_revision();
create trigger card_counters_maintain
  after insert or update or delete on public.messages
  for each row execute function public.card_counters_maintain();
create trigger messages_tag_mentions
  after insert or update of body on public.messages
  for each row execute function public.log_tag_mentions_from_body();
create trigger rate_limit_card_comments
  after insert on public.messages
  for each row when (new.card_id is not null)
  execute function public.rate_limit_person('comment_create');
create trigger rate_limit_board_messages
  after insert on public.messages
  for each row when (new.card_id is null and new.board_id is not null)
  execute function public.rate_limit_person('message_create');
create trigger rt_broadcast_messages
  after insert or update or delete on public.messages
  for each row execute function public.rt_board_broadcast_message();
create trigger rt_workspace_feed_messages
  after insert or update or delete on public.messages
  for each row execute function public.rt_workspace_feed_notice();

-- ---------------------------------------------------------------------
-- Sending, deleting, read position and level.
-- ---------------------------------------------------------------------

-- Parallel senders queue on the channel row; a failed send gives the
-- number back with its transaction.
create function public.next_message_seq(p_channel_id uuid)
returns bigint
language sql
security definer
set search_path = public
as $$
  update public.channels set last_seq = last_seq + 1
  where id = p_channel_id
  returning last_seq
$$;
revoke all on function public.next_message_seq(uuid) from public, anon, authenticated;

-- The one function that sends a message, for the app and for agents.
create function public.post_message(p_channel_id uuid, p_body text, p_client_op uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  if v_id is null then
    insert into public.messages (channel_id, author, body, seq, client_op)
    values (p_channel_id, v_person, left(p_body, 4000),
            public.next_message_seq(p_channel_id), p_client_op)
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

  if v_new then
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

  select coalesce(nullif(p.display_name, ''), 'Someone'), nullif(p.avatar_url, '')
    into v_author, v_avatar
  from public.profiles p where p.id = v_account;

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
$$;
revoke all on function public.post_message(uuid, text, uuid) from public, anon;
grant execute on function public.post_message(uuid, text, uuid) to authenticated, service_role;

-- Your own always; anyone's for the workspace owner and admins, and for
-- a team admin of a team that can edit the board. A tombstone stays.
create function public.delete_message(p_id uuid, p_entity text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row  public.messages%rowtype;
  v_ws_role text;
  v_role text;
  v_team uuid;
begin
  select * into v_row from public.messages m
  where m.id = p_id and m.deleted_at is null
    and (m.card_id is not null) = (p_entity = 'comment')
    and m.board_id is not null
  for update;
  if found then
    v_ws_role := public.user_workspace_role(v_row.workspace_id);
    if public.account_of(v_row.author) = auth.uid() then
      v_role := 'author';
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
$$;
revoke all on function public.delete_message(uuid, text) from public, anon, authenticated;

create or replace function public.delete_comment(p_id uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$ select public.delete_message(p_id, 'comment') $$;

create or replace function public.delete_board_message(p_id uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$ select public.delete_message(p_id, 'message') $$;

-- The board's or the card's channel, as far as the caller can see it.
create function public.channel_of(p_scope_type text, p_scope_id uuid)
returns uuid
language sql
stable
set search_path = public
as $$
  select c.id from public.channels c
  where (p_scope_type = 'board' and c.kind = 'board' and c.board_id = p_scope_id)
     or (p_scope_type = 'card' and c.kind = 'card' and c.card_id = p_scope_id)
$$;

create function public.get_chat_level(p_scope_type text, p_scope_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  select s.level from public.channel_state s
  where s.channel_id = public.channel_of(p_scope_type, p_scope_id)
    and public.account_of(s.team_id) = auth.uid()
$$;

-- Null goes back to the default.
create function public.set_chat_level(p_scope_type text, p_scope_id uuid, p_level text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel uuid := public.channel_of(p_scope_type, p_scope_id);
  v_person  uuid;
begin
  if public.user_channel_access(v_channel) is null then
    perform public.orb_raise('NOT_FOUND', 'conversation not found or no access', jsonb_build_object('entity', 'channel'));
  end if;
  select public.person_of(c.workspace_id, auth.uid()) into v_person
  from public.channels c where c.id = v_channel;
  insert into public.channel_state (channel_id, team_id, level)
  values (v_channel, v_person, p_level)
  on conflict (channel_id, team_id)
  do update set level = excluded.level, updated_at = now();
end;
$$;
revoke all on function public.set_chat_level(text, uuid, text) from public, anon;
grant execute on function public.set_chat_level(text, uuid, text) to authenticated, service_role;

-- Read state is stored as a message number. The screens still speak in
-- times: the time of the last message read.
create or replace function public.get_chat_seen(p_scope_type text, p_scope_id uuid)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select max(m.created_at)
  from public.channel_state s
  join public.messages m on m.channel_id = s.channel_id and m.seq <= s.last_read_seq
  where s.channel_id = public.channel_of(p_scope_type, p_scope_id)
    and public.account_of(s.team_id) = auth.uid()
$$;

create or replace function public.mark_chat_seen(
  p_scope_type text, p_scope_id uuid, p_seen_at timestamptz default now())
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_channel uuid := public.channel_of(p_scope_type, p_scope_id);
  v_person  uuid;
  v_seq     bigint;
begin
  -- Nothing to mark on a conversation the caller cannot read.
  if public.user_channel_access(v_channel) is null then
    return null;
  end if;
  select public.person_of(c.workspace_id, auth.uid()) into v_person
  from public.channels c where c.id = v_channel;
  select coalesce(max(m.seq), 0) into v_seq
  from public.messages m
  where m.channel_id = v_channel
    and date_trunc('milliseconds', m.created_at) <= p_seen_at;
  insert into public.channel_state (channel_id, team_id, last_read_seq)
  values (v_channel, v_person, v_seq)
  on conflict (channel_id, team_id)
  do update set last_read_seq = greatest(public.channel_state.last_read_seq, excluded.last_read_seq),
                updated_at = now();
  return public.get_chat_seen(p_scope_type, p_scope_id);
end;
$$;
revoke all on function public.mark_chat_seen(text, uuid, timestamptz) from public, anon;
grant execute on function public.mark_chat_seen(text, uuid, timestamptz) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Everything that read the old tables.
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.card_counters_maintain()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_card uuid;
begin
  if tg_op = 'DELETE' then
    v_card := old.card_id;
  elsif tg_op = 'UPDATE' then
    -- Only the alive-flip matters: a body edit (deleted_at stays null)
    -- cannot change the counts.
    if (old.deleted_at is null) <> (new.deleted_at is null) then
      v_card := new.card_id;
    end if;
  else
    v_card := new.card_id; -- INSERT: alive by definition
  end if;
  if v_card is null then
    return null;
  end if;
  -- The purge paths delete cards (and boards) with the comments cascading
  -- behind them — by the time this trigger fires there, the card row is
  -- already gone, and a recompute would re-insert a counter for a dead
  -- card (FK abort — the whole purge transaction would roll back). The
  -- cascade owns the counters in that case; maintenance is for live
  -- cards only. (Cascade order between comments and counters is
  -- unspecified, so the guard — not the ordering — is what makes this
  -- deterministic.)
  if not exists (select 1 from public.cards where id = v_card) then
    return null;
  end if;
  insert into public.card_counters (card_id, comment_count, last_comment_at)
  select v_card, count(*), max(cc.created_at)
    from public.messages cc
   where cc.card_id = v_card and cc.deleted_at is null
  on conflict (card_id) do update
    set comment_count = excluded.comment_count,
        last_comment_at = excluded.last_comment_at;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.bump_board_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  target uuid := null;
begin
  -- Resolve the changed row's board. Card-side tables carry only card_id
  -- (the board comes off the card); the rest carry board_id directly.
  case TG_TABLE_NAME
    when 'boards' then target := coalesce(new.id, old.id);
    when 'card_tags' then
      target := (select board_id from public.cards where id = coalesce(new.card_id, old.card_id));
    when 'card_assignees' then
      target := (select board_id from public.cards where id = coalesce(new.card_id, old.card_id));
    else target := coalesce(new.board_id, old.board_id);
  end case;
  -- Null target = a card-side row whose card is already gone (a cascade):
  -- the cards trigger bumps that board anyway. Skip rather than fail.
  if target is null then
    return null;
  end if;
  -- The board row may already be gone (a cascade off a board DELETE fires
  -- child triggers after the board row is deleted): nothing to bump —
  -- the revision row dies with the board.
  if not exists (select 1 from public.boards where id = target) then
    return null;
  end if;
  insert into public.board_revisions (board_id, revision) values (target, 1)
    on conflict (board_id) do update set revision = public.board_revisions.revision + 1;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_board_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return old;
  end if;
  if exists (select 1 from public.cards c where c.board_id = old.id) then
    raise exception 'this board holds cards and cannot be hard-deleted — retire it instead (nothing is lost; it can be revived)';
  end if;
  if exists (select 1 from public.messages m where m.board_id = old.id) then
    raise exception 'this board holds chat messages and cannot be hard-deleted — retire it instead (nothing is lost; it can be revived)';
  end if;
  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_workspace_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_cards int;
  v_messages int;
  v_members int;
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return old;
  end if;
  -- Everyone but the person deleting it. With no person (an account
  -- delete, an operator) one member is that owner.
  select case when auth.uid() is null then greatest(count(*) - 1, 0)
              else count(*) filter (where user_id <> auth.uid()) end
    into v_members
  from public.workspace_members
  where workspace_id = old.id;
  if v_members > 0 then
    raise exception 'this workspace still has % other member% — remove them (or transfer ownership) before deleting; their boards and content would go with it',
      v_members, case when v_members = 1 then '' else 's' end;
  end if;
  select count(*) into v_cards
  from public.cards c
  join public.boards b on b.id = c.board_id
  where b.workspace_id = old.id;
  if v_cards > 0 then
    raise exception 'boards in this workspace still hold % card% — work cannot be deleted; the workspace keeps its boards (retire the finished ones)',
      v_cards, case when v_cards = 1 then '' else 's' end;
  end if;
  select count(*) into v_messages
  from public.messages m
  where m.workspace_id = old.id;
  if v_messages > 0 then
    raise exception 'boards in this workspace still hold % chat message% — work cannot be deleted; the workspace keeps its boards',
      v_messages, case when v_messages = 1 then '' else 's' end;
  end if;
  perform set_config('orbit.purge', 'on', true);
  -- Memberships end while the workspace still exists, so the people in
  -- it hear about it and nothing they held outlives them.
  perform set_config('orbit.workspace_dying', 'on', true);
  delete from public.team_members m using public.teams t
   where t.id = m.team_id and t.workspace_id = old.id and t.kind = 'person';
  perform set_config('orbit.workspace_dying', '', true);
  return old;
end;
$function$;

CREATE OR REPLACE FUNCTION public.log_tag_mentions_from_body()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_tags uuid[];
  v_where text;
  v_source uuid;
  v_card uuid;
  v_card_title text;
  v_board uuid;
  v_snippet text;
  v_actor uuid;
  v_detail jsonb;
begin
  if tg_table_name = 'messages' then
    v_source := new.id;
    v_board := new.board_id;
    v_actor := new.author;
    if new.card_id is null then
      v_where := 'chat';
    else
      v_where := 'comment';
      v_card := new.card_id;
      v_card_title := (select title from public.cards where id = new.card_id);
    end if;
    v_snippet := left(regexp_replace(regexp_replace(
                   new.body, '\[[^\]\n]*\]\([a-z]+:[0-9a-f-]+\)', '…', 'g'),
                   '\s+', ' ', 'g'), 160);
    v_tags := coalesce(array(
      select distinct (m[1])::uuid
      from regexp_matches(new.body, '\(tag:([0-9a-f-]{36})\)', 'g') m
    ), '{}'::uuid[]);
    if tg_op = 'UPDATE' then
      -- An edit logs only the tags newly cited in the new body.
      v_tags := array (
        select unnest(v_tags)
        except
        select unnest(coalesce(array(
          select distinct (m[1])::uuid
          from regexp_matches(coalesce(old.body, ''), '\(tag:([0-9a-f-]{36})\)', 'g') m
        ), '{}'::uuid[]))
      );
    end if;
  else -- cards: the description — log only tags NEW to it
    v_where := 'description';
    v_card := new.id;
    v_card_title := new.title;
    v_board := new.board_id;
    v_actor := auth.uid();
    v_snippet := left(regexp_replace(regexp_replace(
                   new.description, '\[[^\]\n]*\]\([a-z]+:[0-9a-f-]+\)', '…', 'g'),
                   '\s+', ' ', 'g'), 160);
    declare
      v_old uuid[] := case when tg_op = 'UPDATE' then coalesce(array(
        select distinct (m[1])::uuid
        from regexp_matches(coalesce(old.description, ''), '\(tag:([0-9a-f-]{36})\)', 'g') m
      ), '{}'::uuid[]) else '{}'::uuid[] end;
    begin
      v_tags := coalesce(array(
        select distinct (m[1])::uuid
        from regexp_matches(coalesce(new.description, ''), '\(tag:([0-9a-f-]{36})\)', 'g') m
      ), '{}'::uuid[]);
      v_tags := array(select unnest(v_tags) except select unnest(v_old));
    end;
  end if;

  if v_tags is null or array_length(v_tags, 1) is null then
    return coalesce(new, old);
  end if;

  -- The chips ride the detail {id, name} — log_event derives tag_ids
  -- from them, and history renders the tag's name as it was cited.
  v_detail := jsonb_build_object(
    'where', v_where,
    'source_id', v_source,
    'snippet', v_snippet,
    'tags', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.id)
      from (
        -- The CITED id survives even when the tag row cannot resolve:
        -- ids come from the citation, names from the lookup.
        select tid as id, t.name
        from unnest(v_tags) as tid
        left join public.tags t on t.id = tid
      ) x
    ), '[]'::jsonb)
  ) || case
    when v_card is not null then jsonb_build_object(
      'card_id', v_card,
      'card_title', coalesce(v_card_title, 'a card'))
    else '{}'::jsonb
  end;

  begin
    perform public.log_event(
      v_actor, 'tag-mention', v_where, coalesce(v_source, v_card), v_board, null,
      v_detail
    );
  exception when others then
    -- Best-effort like every event write: a mention must never fail the
    -- mutation it rides on.
    raise warning 'tag mention log failed: %', sqlerrm;
  end;

  return coalesce(new, old);
end;
$function$;

CREATE OR REPLACE FUNCTION public.changes_since_board(p_board_id uuid, p_since_rev bigint, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_head    bigint;
  v_oldest  bigint;
  v_count   bigint;
  v_changes jsonb;
  v_limit   integer := greatest(coalesce(p_limit, 200), 1);
begin
  -- The head cursor. No revision row = the board is gone (0032's
  -- cascade): nothing can be replayed or folded onto it.
  select revision into v_head
  from public.board_revisions
  where board_id = p_board_id;
  if v_head is null then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', null);
  end if;

  -- Current or ahead: nothing to fold. Empty changes, head echoed —
  -- the client's cursor never moves backwards off this answer.
  if p_since_rev is null or p_since_rev >= v_head then
    return jsonb_build_object('mode', 'changes', 'head_rev', v_head,
                              'changes', '[]'::jsonb);
  end if;

  -- Retention: the gap must start inside the replayable window (the
  -- rev-stamped era; a future events-retention job tightens this the
  -- same way). A partial window would look converged and stay stale.
  select min(rev) into v_oldest
  from public.events
  where board_id = p_board_id and rev is not null and audience = 'board';
  if v_oldest is null or p_since_rev < v_oldest - 1 then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', v_head);
  end if;

  -- The bound: zero replayable changes, or more than v_limit of them,
  -- is a snapshot, not a (worse) guess. Zero means every bump in the
  -- gap logged no event (the 0130 coverage gap) — the head may carry
  -- row changes the log never recorded, so only a snapshot is honest.
  -- Over the limit, a truncated replay has the same lie as a partial
  -- window. Both counts are bounded: stop at v_limit + 1.
  select count(*) into v_count
  from (
    select 1 from public.events
    where board_id = p_board_id and rev > p_since_rev and audience = 'board'
    limit v_limit + 1
  ) bounded;
  if v_count = 0 or v_count > v_limit then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', v_head);
  end if;

  -- The changes: log entries past since_rev, each with the CURRENT row
  -- read back through the caller's RLS (a row deleted or hidden during
  -- the gap reads NULL — the client folds a delete; that IS the
  -- removal signal). op is 0130's kind→op mapping, verbatim.
  select coalesce(jsonb_agg(c.change order by c.change_id), '[]'::jsonb)
  into v_changes
  from (
    select r.change_id, jsonb_build_object(
      'change_id', r.change_id,
      'rev',       r.rev,
      'entity',    r.entity,
      'id',        r.id,
      'op',        r.op,
      'kind',      r.kind,
      'row', case
        when r.op = 'delete' then null
        when r.entity = 'list' then (
          select jsonb_build_object(
            'id',          l.id,
            'board_id',    l.board_id,
            'name',        l.name,
            'position',    l.position,
            'description', l.description,
            'client_op',   l.client_op,
            'created_at',  l.created_at)
          from public.lists l where l.id = r.id)
        when r.entity = 'card' then (
          select jsonb_build_object(
            'id',          c.id,
            'board_id',    c.board_id,
            'list_id',     c.list_id,
            'number',      c.number,
            'title',       c.title,
            'description', c.description,
            'position',    c.position,
            'priority',    c.priority,
            'resolved_at', c.resolved_at,
            'resolved_by', c.resolved_by,
            'created_by',  c.created_by,
            'client_op',   c.client_op,
            'created_at',  c.created_at,
            'updated_at',  c.updated_at)
          from public.cards c where c.id = r.id)
        when r.entity = 'board' then (
          select jsonb_build_object(
            'id',                b.id,
            'name',              b.name,
            'description',       b.description,
            'workspace_id',      b.workspace_id,
            'created_by',        b.created_by,
            'access_delegation', b.access_delegation,
            'client_op',         b.client_op,
            'retired_at',        b.retired_at,
            'retired_by',        b.retired_by,
            'created_at',        b.created_at,
            'updated_at',        b.updated_at)
          from public.boards b where b.id = p_board_id)
        when r.entity = 'comment' then (
          select jsonb_build_object(
            'id',          cc.id,
            'card_id',     cc.card_id,
            'board_id',    cc.board_id,
            'workspace_id', cc.workspace_id,
            'user_id',     public.account_of(cc.author),
            'body',        cc.body,
            'seq',         cc.seq,
            'client_op',   cc.client_op,
            'agent',       cc.agent,
            'edited_at',   cc.edited_at,
            'created_at',  cc.created_at)
          from public.messages cc where cc.id = r.id and cc.card_id is not null)
        when r.entity = 'message' then (
          select jsonb_build_object(
            'id',           bm.id,
            'board_id',     bm.board_id,
            'workspace_id', bm.workspace_id,
            'user_id',      public.account_of(bm.author),
            'body',         bm.body,
            'seq',          bm.seq,
            'client_op',    bm.client_op,
            'agent',        bm.agent,
            'edited_at',    bm.edited_at,
            'created_at',   bm.created_at)
          from public.messages bm where bm.id = r.id and bm.card_id is null)
        else null
      end
    ) as change
    from (
      select e.id as change_id,
             e.rev,
             e.entity_type as entity,
             e.entity_id   as id,
             e.kind,
             case
               when e.kind in ('created', 'list.created', 'board.created',
                               'comment.created', 'chat.message')
                 then 'insert'
               when e.kind = 'list.deleted' then 'delete'
               else 'update'
             end as op
      from public.events e
      where e.board_id = p_board_id and e.rev > p_since_rev and e.audience = 'board'
      order by e.id
      limit v_limit
    ) r
  ) c;

  return jsonb_build_object('mode', 'changes', 'head_rev', v_head,
                            'changes', v_changes);
end;
$function$;


create or replace function public.chat_audience_level(p_board_id uuid, p_card_id uuid, p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select s.level
  from public.channels c
  join public.channel_state s on s.channel_id = c.id
  join public.teams t on t.id = s.team_id and t.kind = 'person' and t.account_id = p_user_id
  where c.kind = (case when p_card_id is null then 'board' else 'card' end)
    and c.board_id = p_board_id
    and c.card_id is not distinct from p_card_id
    -- the caller can see the board whose chat is being written
    and public.user_board_access(p_board_id) is not null
    and public.user_board_access_for(p_board_id, p_user_id) is not null
$$;

CREATE OR REPLACE FUNCTION public.notify_comment_mentions(p_comment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_card_id   uuid;
  v_board_id  uuid;
  v_body      text;
  v_followers uuid[];
  v_res       jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select cm.card_id, cm.board_id, cm.body
  into v_card_id, v_board_id, v_body
  from public.messages cm
  where cm.id = p_comment_id
    and cm.card_id is not null
    and public.account_of(cm.author) = auth.uid()
    and cm.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- The card's followers (creator, assignees, anyone who has posted)
  -- ride the level default.
  select coalesce(array_agg(f.uid), '{}'::uuid[]) into v_followers
  from (
    select public.account_of(c.created_by) as uid from public.cards c where c.id = v_card_id
    union
    select tm.user_id from public.card_assignees a
    join public.team_members tm on tm.team_id = a.team_id
    where a.card_id = v_card_id
    union
    select public.account_of(m.author) from public.messages m
    where m.card_id = v_card_id and m.deleted_at is null
  ) f
  where f.uid is not null;

  v_res := public.notify_chat_mentions(auth.uid(), v_board_id, v_card_id, v_body, v_followers);

  -- The rows the comment justifies, from the resolver's own sets.
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select (r->>'user_id')::uuid, r->>'kind', v_card_id, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from jsonb_array_elements(coalesce(v_res->'loud', '[]'::jsonb)
                            || coalesce(v_res->'quiet', '[]'::jsonb)) as r
    ) as x(user_id, kind, card_id, board_id, actor_id, body)));

  return jsonb_build_object(
    'loud', v_res->'loud',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_board_message_mentions(p_message_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_body     text;
  v_res      jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select m.board_id, m.body
  into v_board_id, v_body
  from public.messages m
  where m.id = p_message_id
    and m.card_id is null
    and public.account_of(m.author) = auth.uid()
    and m.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
  if public.user_board_access(v_board_id) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;

  v_res := public.notify_chat_mentions(auth.uid(), v_board_id, null, v_body, '{}'::uuid[]);

  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select (r->>'user_id')::uuid, r->>'kind', null, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from jsonb_array_elements(coalesce(v_res->'loud', '[]'::jsonb)
                            || coalesce(v_res->'quiet', '[]'::jsonb)) as r
    ) as x(user_id, kind, card_id, board_id, actor_id, body)));

  return jsonb_build_object(
    'loud', v_res->'loud',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$function$;

CREATE OR REPLACE FUNCTION public.log_card_mentions(p_body text, p_where text, p_board_id uuid, p_card_id uuid DEFAULT NULL::uuid, p_source_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_name text;
  v_card_title text;
  v_snippet text;
  v_actor uuid;
  v_count integer := 0;
  v_mentioned record;
begin
  -- The actor is whoever the caller's JWT says they are — never a
  -- parameter a client could forge.
  v_actor := auth.uid();
  if p_where not in ('chat', 'comment', 'description') then
    raise exception 'unknown mention source: %', p_where;
  end if;
  if v_actor is null or p_board_id is null then
    return 0;  -- nothing citable without a place or an identity
  end if;
  if (p_where in ('comment', 'description') and p_card_id is null)
     or (p_where in ('chat', 'comment') and p_source_id is null) then
    return 0;  -- comments need their message anchor; descriptions use the host card
  end if;
  -- The anchor must be REAL: a forged p_source_id could otherwise hang
  -- a trail row on an invented message. The source must also sit where
  -- the caller says it does.
  if p_where = 'chat' then
    if not exists (
      select 1 from public.messages m
      where m.id = p_source_id and m.board_id = p_board_id and m.card_id is null
        and m.deleted_at is null
    ) then
      return 0;
    end if;
  elsif p_where = 'comment' then
    if not exists (
      select 1 from public.messages cm
      where cm.id = p_source_id and cm.card_id = p_card_id and cm.deleted_at is null
    ) then
      return 0;
    end if;
  else
    if not exists (select 1 from public.cards c where c.id = p_card_id) then
      return 0;
    end if;
  end if;

  select name into v_board_name from public.boards where id = p_board_id;
  if p_card_id is not null then
    select title into v_card_title from public.cards where id = p_card_id;
  end if;

  -- Display-ready snippet: chips flatten to '…' so the preview reads as
  -- prose, not markup.
  v_snippet := left(
    regexp_replace(
      regexp_replace(coalesce(p_body, ''), '\[[^\]\n]*\]\([a-z-]+:[0-9a-f-]+\)', '…', 'g'),
      '\s+', ' ', 'g'),
    120);

  for v_mentioned in
    -- Both citation forms: cross-board card:<uuid> links, and the #
    -- menu's same-board #N (plain text — the renderer's reference
    -- pre-pass linkifies it at display time; only numbers that exist
    -- on the mention's board resolve, exactly like the pre-pass).
    select distinct mc.id, mc.board_id
    from (
      select m[1]::uuid as cid
      from regexp_matches(coalesce(p_body, ''),
                          '\]\(card:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      union
      select c.id as cid
      from regexp_matches(
             -- Same protections as the renderer's pre-pass: never
             -- inside an existing [label](href) span, and the same
             -- lead-character rule (no URLs, no code).
             regexp_replace(coalesce(p_body, ''), '\[[^\]\n]*\]\([^)\n]*\)', '', 'g'),
             '(^|[^/\w&])#(\d+)', 'g') as m
      join public.cards c
        on c.board_id = p_board_id
       and c.number = m[2]::int
    ) ids
    join public.cards mc on mc.id = ids.cid
    -- A comment/description mentioning its own host card is not news —
    -- the comment already sits in that card's trail.
    where mc.id is distinct from p_card_id
  loop
    -- The actor must be able to see the mentioned card's board. Inside
    -- mcp_exec the transaction-local jwt claims make auth.uid() the
    -- PAT's user; from the app it is the session user.
    if public.user_board_access(v_mentioned.board_id) is null then
      continue;
    end if;
    -- Idempotent: a retried call for the same source does not duplicate
    -- the trail row (same card, same source anchor, same actor).
    if exists (
      select 1 from public.events e
      where e.card_id = v_mentioned.id
        and e.kind = 'mentioned'
        and e.actor_id = public.person_of((select b.workspace_id from public.boards b where b.id = v_mentioned.board_id), v_actor)
        and coalesce(e.detail->>'message_id', e.detail->>'comment_id', e.detail->>'card_id') = p_source_id::text
    ) then
      continue;
    end if;
    perform public.log_event(
      v_actor, 'mentioned', 'card', v_mentioned.id, v_mentioned.board_id, v_mentioned.id,
      jsonb_build_object(
        'where', p_where,
        'board_id', p_board_id,
        'board_name', coalesce(v_board_name, 'a board'),
        'snippet', v_snippet
      ) || case
        when p_where = 'chat' then jsonb_build_object('message_id', p_source_id)
        when p_where = 'comment' then jsonb_build_object(
          'comment_id', p_source_id,
          'card_id', p_card_id,
          'card_title', coalesce(v_card_title, 'a card'))
        else jsonb_build_object(
          'card_id', p_card_id,
          'card_title', coalesce(v_card_title, 'a card'))
      end
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.log_board_mentions(p_body text, p_where text, p_board_id uuid, p_card_id uuid DEFAULT NULL::uuid, p_source_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_person uuid;
  v_actor_name text;
  v_source_name text;
  v_card_title text;
  v_count integer := 0;
  v_target record;
  v_msg text;
  v_hash text;
  v_op uuid;
begin
  v_actor := auth.uid();
  if p_where not in ('chat', 'comment', 'description') then
    raise exception 'unknown mention source: %', p_where;
  end if;
  if v_actor is null or p_board_id is null then
    return 0;
  end if;
  if (p_where in ('comment', 'description') and p_card_id is null)
     or (p_where in ('chat', 'comment') and p_source_id is null) then
    return 0;
  end if;
  -- The anchor must be real and sit where the caller says it does.
  if p_where = 'chat' then
    if not exists (
      select 1 from public.messages m
      where m.id = p_source_id and m.board_id = p_board_id and m.card_id is null
        and m.deleted_at is null
    ) then
      return 0;
    end if;
  elsif p_where = 'comment' then
    if not exists (
      select 1 from public.messages cm
      where cm.id = p_source_id and cm.card_id = p_card_id and cm.deleted_at is null
    ) then
      return 0;
    end if;
  else
    if not exists (select 1 from public.cards c where c.id = p_card_id) then
      return 0;
    end if;
  end if;

  select name into v_source_name from public.boards where id = p_board_id;
  if p_card_id is not null then
    select title into v_card_title from public.cards where id = p_card_id;
  end if;
  -- The actor's display name (email prefix as the fallback) — the body
  -- names who mentioned the board, not just the chat header.
  select coalesce(nullif(p.display_name, ''), split_part(p.email, '@', 1))
    into v_actor_name
    from public.profiles p
   where p.id = v_actor;
  v_actor_name := coalesce(v_actor_name, 'someone');

  -- The backlinks are system-authored (0118): exempt from the message
  -- creation limit for this loop only. The flag wraps the whole loop —
  -- a reset between the insert and FOUND would clobber it — and is
  -- transaction-local, so the caller's own writes still count.
  perform set_config('orbit.rate_exempt', 'on', true);
  for v_target in
    select distinct b.id, b.name, b.workspace_id
    from regexp_matches(coalesce(p_body, ''),
                        '\]\(board:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
    join public.boards b on b.id = m[1]::uuid
    -- A board mentioned in its own chat is not news.
    where b.id is distinct from p_board_id
  loop
    -- Posting to a board's chat needs edit access there.
    if public.user_board_access(v_target.id) is distinct from 'edit' then
      continue;
    end if;

    v_person := public.person_of(v_target.workspace_id, v_actor);

    -- The board label is neutral ("a board"): the renderer resolves the
    -- real name for viewers who can reach it — the name is NOT stored in
    -- the body, because every member of this board reads the raw text.
    -- The ?m/?c/?e suffixes thread the source anchor to the chip click.
    v_msg := case p_where
      when 'chat' then
        '[@' || v_actor_name || '](team:' || v_person || ') mentioned this board in the [a board](board:' || p_board_id || '?m=' || p_source_id || ') chat'
      when 'comment' then
        '[@' || v_actor_name || '](team:' || v_person || ') mentioned this board in a comment on [#' || coalesce(v_card_title, 'a card') || '](card:' || p_card_id || '?c=' || p_source_id || ')'
      else
        '[@' || v_actor_name || '](team:' || v_person || ') mentioned this board in [#' || coalesce(v_card_title, 'a card') || '](card:' || p_card_id || '?e=description)'
    end;

    -- Deterministic client_op: one backlink message per (source, target)
    -- pair, however many retries or re-edits follow. ON CONFLICT is the
    -- atomic backstop on top of the exists check — concurrent callers
    -- can no longer double-post.
    v_hash := md5('board-mention:' || p_where || ':' || coalesce(p_source_id::text, '') || ':' || v_target.id::text);
    v_op := substr(v_hash, 1, 8) || '-' || substr(v_hash, 9, 4) || '-' ||
            substr(v_hash, 13, 4) || '-' || substr(v_hash, 17, 4) || '-' ||
            substr(v_hash, 21, 12);

    insert into public.messages (channel_id, author, body, seq, client_op)
    select c.id, v_person, v_msg, public.next_message_seq(c.id), v_op
    from public.channels c
    where c.kind = 'board' and c.board_id = v_target.id
    on conflict (client_op) where client_op is not null do nothing;
    if found then
      v_count := v_count + 1;
    end if;
  end loop;
  perform set_config('orbit.rate_exempt', '', true);

  return v_count;
end;
$function$;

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
  where deleted_at is null and card_id is null
    and workspace_id = p_workspace_id
    and position('](tag:' || p_source_tag_id::text || ')' in body) > 0;
  get diagnostics v_messages = row_count;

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

CREATE OR REPLACE FUNCTION public.mcp_search(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_query text;
  v_type text;
  v_author uuid;
  v_team uuid;
  v_tag uuid;
  v_board_id uuid;
  v_from timestamptz;
  v_to timestamptz;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
  v_page jsonb;
  -- card-number lookup (card #237)
  v_n int;         -- the number the query names; null = a text query
  v_cur_rank int;  -- the cursor's rank block: 0 = exact number matches
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  -- Parse and normalize the filters.
  v_query := nullif(btrim(coalesce(p_arg->>'query', '')), '');
  -- A bare integer or #N is a card-number lookup (card #237): the number
  -- matches the cards carrying it — ranked first below — while the
  -- canonical digits remain the text pattern, so titles, bodies and
  -- board names containing them still match, and #004 and 4 search alike.
  -- Past the int4 column no card can carry the value, so it stays text.
  v_n := null;
  if v_query ~ '^#?[0-9]+$' then
    begin
      v_n := regexp_replace(v_query, '^#', '')::int;
    exception when numeric_value_out_of_range then
      v_n := null;
    end;
  end if;
  if v_n is not null then
    v_query := v_n::text;
  end if;
  v_query := case when v_query is null then null
                  else replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') end;
  v_type   := nullif(p_arg->>'type', '');
  if v_type is not null and v_type not in ('card', 'comment', 'message', 'board', 'all') then
    perform public.orb_raise('VALIDATION', 'type must be one of card, comment, message, board, all', jsonb_build_object('entity', 'board'));
  end if;
  v_author := nullif(p_arg->>'author_id', '')::uuid;
  v_team   := nullif(p_arg->>'team_id', '')::uuid;
  v_tag    := nullif(p_arg->>'tag_id', '')::uuid;
  v_board_id := nullif(p_arg->>'board_id', '')::uuid;
  begin
    v_from := nullif(p_arg->>'from', '')::timestamptz;
    v_to   := nullif(p_arg->>'to', '')::timestamptz;
  exception when others then
    perform public.orb_raise('VALIDATION', 'invalid from/to — use ISO 8601 dates');
  end;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  -- Number-query cursors carry the rank as a third segment: page 2 must
  -- neither drop text matches whose created_at sorts before the number
  -- block nor resurface number rows page 1 already returned, and a
  -- cursor without the block cannot say which side of the boundary it
  -- sits on — so it is rejected, not guessed. Text queries rank every
  -- row alike and keep the classic two-segment cursor (rank a constant
  -- 0).
  if v_cur is not null then
    begin
      v_cur_rank := nullif(split_part(v_cur, '|', 3), '')::int;
    exception when others then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end;
    if v_n is not null and coalesce(v_cur_rank, -1) not in (0, 1) then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end if;
  end if;
  if v_n is null then
    v_cur_rank := 0;
  end if;
  select coalesce(jsonb_agg(to_jsonb(p)
             -- exact number matches first (card #237), then the rest newest
             order by (case when v_n is null or p.type = 'card' and p.number = v_n then 0 else 1 end),
                      p.created_at desc, p.id desc), '[]'::jsonb) into v_page
  from (
    select * from (
      -- cards
      select 'card' as type, c.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, null::text as body,
             c.created_by as author_id, c.priority, c.created_at
      from public.cards c
      where (v_type is null or v_type = 'all' or v_type = 'card')
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null
             or (v_n is not null and c.number = v_n)
             or c.title ilike '%' || v_query || '%'
             or c.description ilike '%' || v_query || '%')
        and (v_author is null or c.created_by = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = public.account_of(c.created_by)))
        and (v_tag is null or exists (
               select 1 from public.card_tags ct where ct.card_id = c.id and ct.tag_id = v_tag))
        and (nullif(p_arg->>'priority', '') is null or c.priority = p_arg->>'priority')
        and (v_from is null or c.created_at >= v_from)
        and (v_to is null or c.created_at <= v_to)
      union all
      -- card comments
      select 'comment' as type, cm.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, cm.body as body,
             cm.author as author_id, null::text as priority, cm.created_at
      from public.messages cm
      join public.cards c on c.id = cm.card_id
      where cm.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'comment')
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null or cm.body ilike '%' || v_query || '%')
        and (v_author is null or cm.author = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = public.account_of(cm.author)))
        and (v_from is null or cm.created_at >= v_from)
        and (v_to is null or cm.created_at <= v_to)
      union all
      -- board messages
      select 'message' as type, m.id, m.board_id, null::int as number,
             (select b.name from public.boards b where b.id = m.board_id) as board_name,
             null::text as title, m.body as body,
             m.author as author_id, null::text as priority, m.created_at
      from public.messages m
      where m.deleted_at is null and m.card_id is null
        and exists (select 1 from public.boards sb where sb.id = m.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'message')
        and (v_board_id is null or m.board_id = v_board_id)
        and (v_query is null or m.body ilike '%' || v_query || '%')
        and (v_author is null or m.author = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = public.account_of(m.author)))
        and (v_from is null or m.created_at >= v_from)
        and (v_to is null or m.created_at <= v_to)
      union all
      -- boards by name
      select 'board' as type, b.id, b.id as board_id, null::int as number,
             b.name as board_name,
             null::text as title, null::text as body,
             b.created_by as author_id, null::text as priority, b.updated_at as created_at
      from public.boards b
      where (v_type is null or v_type = 'all' or v_type = 'board')
        and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', b.workspace_id)
        and (v_board_id is null or b.id = v_board_id)
        and (v_query is null or b.name ilike '%' || v_query || '%')
        and (v_author is null or b.created_by = v_author)
        and (v_from is null or b.updated_at >= v_from)
        and (v_to is null or b.updated_at <= v_to)
    ) u
    where (v_cur_key is null
           -- keyset across the rank boundary: rows in a later block, or
           -- rows in the cursor's block that sort after the cursor row
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) > v_cur_rank
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) = v_cur_rank
              and (u.created_at, u.id) <= (v_cur_key::timestamptz, v_cur_id))
    order by (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end),
             u.created_at desc, u.id desc
    limit v_limit + 1
  ) p;
  -- One extra row was fetched: it only decides whether there is a
  -- next page (and seeds the cursor); it is not returned.
  if jsonb_array_length(v_page) > v_limit then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'items', (select jsonb_agg(t.x order by t.i)
                from jsonb_array_elements(v_page) with ordinality as t(x, i)
                where t.i <= v_limit),
      'next_cursor', (v_page -> v_limit ->> 'created_at') || '|' || (v_page -> v_limit ->> 'id')
        -- number queries append the rank segment (see the cursor parse)
        || case when v_n is null then ''
                else '|' || (case when (v_page -> v_limit ->> 'type') = 'card'
                                       and coalesce((v_page -> v_limit ->> 'number')::int, -1) = v_n
                                  then '0' else '1' end)
                end
    ));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', v_page, 'next_cursor', null));

-- ── boards ──────────────────────────────────────────────────────────
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_add_comment(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_card_id  uuid;
  v_board_id uuid;
  v_ws       uuid;
  v_sent     jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The body contract the app's cleanText enforced: non-empty, at the
  -- column's limit (the MCP schema already caps agents at 2000).
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Comment cannot be empty', jsonb_build_object('entity', 'comment'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- The card may still be known by its provisional (temp) id — the
  -- durable row carries the same client_op. RLS gates the fallback.
  if not exists (select 1 from public.cards c where c.id = v_card_id)
     and p_arg ? 'card_client_op' then
    select c.id into v_card_id
    from public.cards c
    where c.client_op = (p_arg->>'card_client_op')::uuid
    limit 1;
  end if;
  select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'add_comment', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_sent := public.post_message(
    (select ch.id from public.channels ch where ch.card_id = v_card_id and ch.kind = 'card'),
    p_arg->>'body', nullif(p_arg->>'client_op', '')::uuid);
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'comment_id', v_sent->'id',
      'message', v_sent->'message',
      'delivered_mentions', v_sent->'delivered_mentions',
      'withheld_mentions', v_sent->'withheld_mentions'),
    -- Web push fan-out; the edge function serialises "data" only.
    'notifications', v_sent->'notifications');
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_post_board_message(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_ws       uuid;
  v_sent     jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Message cannot be empty', jsonb_build_object('entity', 'message'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'post_board_message', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  v_sent := public.post_message(
    (select ch.id from public.channels ch where ch.board_id = v_board_id and ch.kind = 'board'),
    p_arg->>'body', nullif(p_arg->>'client_op', '')::uuid);
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'message_id', v_sent->'id',
      'message', v_sent->'message',
      'delivered_mentions', v_sent->'delivered_mentions',
      'withheld_mentions', v_sent->'withheld_mentions'),
    'notifications', v_sent->'notifications');
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_edit_comment(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_body     text;
  v_card_id  uuid;
  v_board_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Comment cannot be empty', jsonb_build_object('entity', 'comment'));
  end if;
  -- Editing is the author's alone (RLS, 0057); deletes are the
  -- role-scoped path, not edits.
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  select cm.body, cm.card_id, cm.board_id
  into v_body, v_card_id, v_board_id
  from public.messages cm
  where cm.id = (p_arg->>'comment_id')::uuid and cm.card_id is not null
    and cm.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'edit_comment', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- An unchanged body is a no-op — no edit marker for a save that
  -- didn't change anything (the app's rule).
  if v_body is distinct from left(p_arg->>'body', 4000) then
    update public.messages
    set body = left(p_arg->>'body', 4000), edited_at = now()
    where id = (p_arg->>'comment_id')::uuid and deleted_at is null;
    if not found then
      perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
    end if;
    -- The EDIT writes backlinks too: a citation added by editing a
    -- comment is a live chip — its trail row and board message must
    -- exist behind it (idempotent on the source anchor). Best effort.
    begin
      perform public.log_card_mentions(left(p_arg->>'body', 4000), 'comment', v_board_id, v_card_id,
              (p_arg->>'comment_id')::uuid);
      perform public.log_board_mentions(left(p_arg->>'body', 4000), 'comment', v_board_id, v_card_id,
              (p_arg->>'comment_id')::uuid);
    exception when others then
      raise warning 'edit_comment backlinks failed: %', sqlerrm;
    end;
  end if;
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('comment_id', (p_arg->>'comment_id')::uuid,
                       'edited', v_body is distinct from left(p_arg->>'body', 4000)));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_edit_board_message(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_body     text;
  v_board_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Message cannot be empty', jsonb_build_object('entity', 'message'));
  end if;
  -- Editing is the author's alone (RLS, 0057); deletes are the
  -- role-scoped path, not edits.
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  select m.body, m.board_id into v_body, v_board_id
  from public.messages m
  where m.id = (p_arg->>'message_id')::uuid and m.card_id is null
    and m.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'edit_board_message', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- An unchanged body is a no-op — no edit marker for a save that
  -- didn't change anything (the app's rule).
  if v_body is distinct from left(p_arg->>'body', 4000) then
    update public.messages
    set body = left(p_arg->>'body', 4000), edited_at = now()
    where id = (p_arg->>'message_id')::uuid and deleted_at is null;
    if not found then
      perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
    end if;
    -- The EDIT writes backlinks too (idempotent on the source anchor).
    -- Best effort.
    begin
      perform public.log_card_mentions(left(p_arg->>'body', 4000), 'chat', v_board_id, null,
              (p_arg->>'message_id')::uuid);
      perform public.log_board_mentions(left(p_arg->>'body', 4000), 'chat', v_board_id, null,
              (p_arg->>'message_id')::uuid);
    exception when others then
      raise warning 'edit_board_message backlinks failed: %', sqlerrm;
    end;
  end if;
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('message_id', (p_arg->>'message_id')::uuid,
                       'edited', v_body is distinct from left(p_arg->>'body', 4000)));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_delete_comment(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.messages cm where cm.id = (p_arg->>'comment_id')::uuid and cm.card_id is not null and cm.deleted_at is null) then
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select cm.workspace_id from public.messages cm where cm.id = (p_arg->>'comment_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'delete_comment', (select cm.workspace_id from public.messages cm where cm.id = (p_arg->>'comment_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Role-scoped soft delete (author / owner / admin / team admin) —
  -- the same RPC the web app calls; stamps the tombstone trail.
  perform public.delete_comment((p_arg->>'comment_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('comment_id', (p_arg->>'comment_id')::uuid, 'deleted', true));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_delete_board_message(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Soft delete: the row stays for history, every read hides it.
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.messages m where m.id = (p_arg->>'message_id')::uuid and m.card_id is null and m.deleted_at is null) then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select m.workspace_id from public.messages m where m.id = (p_arg->>'message_id')::uuid))
       or not public.mcp_op_ok(p_ws_ops, 'delete_board_message', (select m.workspace_id from public.messages m where m.id = (p_arg->>'message_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Role-scoped soft delete (author / owner / admin / team admin) —
  -- the same RPC the web app calls; stamps the tombstone trail.
  perform public.delete_board_message((p_arg->>'message_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('message_id', (p_arg->>'message_id')::uuid, 'deleted', true));

-- ── workspaces + invites ────────────────────────────────────────────
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_list_comments(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_card_id uuid;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_card_id := (p_arg->>'card_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.cards c where c.id = v_card_id) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id))
       or not public.mcp_op_ok(p_ws_ops, 'list_comments', (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');      v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_int(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'body', p.body, 'author_id', p.author, 'seq', p.seq,
        'edited', p.edited_at is not null, 'edited_at', p.edited_at, 'created_at', p.created_at,
        'agent', p.agent
      ) order by p.seq, p.id)
      from (
        select cm.id, cm.body, cm.author, cm.seq, cm.edited_at, cm.created_at, cm.agent
        from public.messages cm
        where cm.card_id = v_card_id
          and cm.deleted_at is null
          and (v_cur_key is null or (cm.seq, cm.id) >= (v_cur_key::bigint, v_cur_id))
        order by cm.seq asc, cm.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select cm.seq::text || '|' || cm.id::text
      from public.messages cm
      where cm.card_id = v_card_id
        and cm.deleted_at is null
        and (v_cur_key is null or (cm.seq, cm.id) >= (v_cur_key::bigint, v_cur_id))
      order by cm.seq asc, cm.id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_list_board_messages(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_board_id := (p_arg->>'board_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'list_board_messages', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_int(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'author_id', p.author, 'body', p.body, 'seq', p.seq,
        'edited', p.edited_at is not null, 'edited_at', p.edited_at, 'created_at', p.created_at,
        'agent', p.agent
      ) order by p.seq, p.id)
      from (
        select m.id, m.author, m.body, m.seq, m.edited_at, m.created_at, m.agent
        from public.messages m
        where m.board_id = v_board_id and m.card_id is null
          and m.deleted_at is null
          and (v_cur_key is null or (m.seq, m.id) >= (v_cur_key::bigint, v_cur_id))
        order by m.seq asc, m.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select m.seq::text || '|' || m.id::text
      from public.messages m
      where m.board_id = v_board_id and m.card_id is null
        and m.deleted_at is null
        and (v_cur_key is null or (m.seq, m.id) >= (v_cur_key::bigint, v_cur_id))
      order by m.seq asc, m.id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_get_board_full(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'get_board_full', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'board', (select to_jsonb(b) || jsonb_build_object('your_access', public.user_board_access(v_board_id)) from public.boards b where b.id = v_board_id),
      'lists', coalesce((
        select jsonb_agg(to_jsonb(l) order by l.position)
        from public.lists l where l.board_id = v_board_id
      ), '[]'::jsonb),
      'cards', coalesce((
        select jsonb_agg(to_jsonb(c) || jsonb_build_object(
          'tags', coalesce((
            select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name)
            from public.card_tags ct
            join public.tags t on t.id = ct.tag_id
            where ct.card_id = c.id
          ), '[]'::jsonb)
        ) order by c.position)
        from public.cards c where c.board_id = v_board_id
      ), '[]'::jsonb),
      'messages', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.id, 'author_id', m.author, 'body', m.body, 'seq', m.seq,
          'edited', m.edited_at is not null, 'created_at', m.created_at
        ) order by m.seq)
        from public.messages m
        where m.board_id = v_board_id and m.card_id is null and m.deleted_at is null
      ), '[]'::jsonb)
    )
  );

end;
$function$;
