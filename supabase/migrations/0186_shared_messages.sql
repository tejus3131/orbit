-- A message whose link somebody puts into another message can be read there,
-- by everyone who can read that other message (ADR-0059). Nothing else of
-- where it came from opens.

create table public.message_shares (
  host_id    uuid not null references public.messages (id) on delete cascade,
  message_id uuid not null references public.messages (id) on delete cascade,
  at         smallint not null,
  primary key (host_id, message_id)
);
create index message_shares_message on public.message_shares (message_id);
alter table public.message_shares enable row level security;
revoke all on public.message_shares from anon, authenticated;
comment on table public.message_shares is
  'Messages shared into other messages. Written by a trigger, read through shared_messages().';

-- The messages a text links to, in the order they stand there: a mention of
-- one, its address, or the short form of that address (`/s/<code>`, which is
-- the address in bytes: src/lib/nav/share.ts).
create or replace function public.linked_messages(p_body text)
returns uuid[] language plpgsql immutable set search_path to 'public' as $$
declare
  v_ids uuid[] := '{}';
  v_hit text[];
  v_id text;
begin
  for v_hit in
    select m from regexp_matches(p_body,
      '(?:\]\((?:message|comment):|/m/|[?&](?:chat|comment)=)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|/s/([A-Za-z0-9_-]{20,250})', 'gi') m
  loop
    v_id := v_hit[1];
    if v_id is null then
      begin
        -- Version byte, then pairs of digits, an id (40 and 16 bytes) as one.
        -- 81 is `chat`, 84 is `comment`.
        v_id := (regexp_match(
          encode(decode(rpad(translate(v_hit[2], '-_', '+/'), (ceil(length(v_hit[2]) / 4.0) * 4)::int, '='), 'base64'), 'hex'),
          '^..(?:40[0-9a-f]{32}|(?!40)..)*?(?:81|84)40([0-9a-f]{32})'))[1];
      exception when others then
        v_id := null;
      end;
    end if;
    if v_id is not null and not v_id::uuid = any (v_ids) then
      v_ids := v_ids || v_id::uuid;
    end if;
    exit when cardinality(v_ids) >= 3;
  end loop;
  return v_ids;
end;
$$;
revoke all on function public.linked_messages(text) from public, anon, authenticated;

-- Sharing is the writer's act: only what they can read themselves, now. What
-- they shared before stays shared while its link stands in the text.
create or replace function public.share_linked_messages()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_ids uuid[] := case when new.deleted_at is null then public.linked_messages(new.body) else '{}' end;
  v_writer uuid;
begin
  if tg_op = 'UPDATE' then
    delete from public.message_shares s where s.host_id = new.id and not s.message_id = any (v_ids);
  end if;
  if cardinality(v_ids) = 0 then
    return null;
  end if;
  v_writer := public.account_of(new.author);
  insert into public.message_shares (host_id, message_id, at)
  select new.id, m.id, l.at
    from unnest(v_ids) with ordinality l (id, at)
    join public.messages m on m.id = l.id
   where m.id <> new.id and m.deleted_at is null
     and public.channel_access_of(m.channel_id, v_writer) is not null
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function public.share_linked_messages() from public, anon, authenticated;

create trigger messages_share
  after insert or update of body, deleted_at on public.messages
  for each row execute function public.share_linked_messages();

-- What was shared into these messages, for whoever can read them. `place` is
-- named only to people who can go there.
create or replace function public.shared_messages(p_hosts uuid[])
returns table (
  host_id uuid, message_id uuid, author_id uuid, author_name text, author_photo text, agent boolean,
  body text, created_at timestamptz, edited_at timestamptz, deleted boolean,
  can_open boolean, place_kind text, place text
) language sql stable security definer set search_path to 'public' as $$
  select s.host_id, m.id, w.account_id, coalesce(a.display_name, w.name, 'Someone'),
         coalesce(a.avatar_url, w.photo), m.agent,
         case when m.deleted_at is null then m.body else '' end,
         m.created_at, m.edited_at, m.deleted_at is not null, o.can_open, c.kind,
         case when o.can_open then
           case c.kind when 'channel' then c.name
                       when 'board' then b.name
                       when 'card' then '#' || k.number || ' ' || k.title end end
    from public.message_shares s
    join public.messages h on h.id = s.host_id and h.deleted_at is null
    join public.messages m on m.id = s.message_id
    join public.channels c on c.id = m.channel_id
    left join public.teams w on w.id = m.author
    left join public.accounts a on a.id = w.account_id
    left join public.boards b on b.id = m.board_id
    left join public.cards k on k.id = m.card_id
    cross join lateral (select public.user_channel_access(m.channel_id) is not null as can_open) o
   where s.host_id = any (p_hosts[1:200]) and public.user_channel_access(h.channel_id) is not null
   order by s.host_id, s.at
$$;
revoke all on function public.shared_messages(uuid[]) from public, anon;
grant execute on function public.shared_messages(uuid[]) to authenticated;

-- Its files come along.
create or replace function public.shared_with_me(p_message_id uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.message_shares s
      join public.messages h on h.id = s.host_id and h.deleted_at is null
     where s.message_id = p_message_id and public.user_channel_access(h.channel_id) is not null)
$$;
revoke all on function public.shared_with_me(uuid) from public, anon;
grant execute on function public.shared_with_me(uuid) to authenticated;

drop policy files_select on public.files;
create policy files_select on public.files for select to authenticated using (
  (public.user_channel_access(channel_id) is not null
    and ((ready and (on_card or message_id is not null)) or public.account_of(uploader) = auth.uid()))
  or (ready and message_id is not null and public.shared_with_me(message_id))
);
