-- 0178: files in chats, comments and on cards (ADR-0053).
--
-- The bytes are in the private bucket `files`, one object per row of
-- public.files, named by the row's id. A message holds `[name](file:<id>)`, the
-- way it holds a mention. Whoever can read the conversation can read its files.
-- Storage objects cannot be deleted from SQL: file_trash says which are to go,
-- and the Worker asks for them.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('files', 'files', false, 25 * 1024 * 1024, array[
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif',
  'application/pdf',
  'video/mp4', 'video/webm', 'video/quicktime',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/wav', 'audio/webm'])
on conflict (id) do nothing;

create table public.files (
  id         uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels (id) on delete cascade,
  -- Written into a message; null while its writer has not sent it yet.
  message_id uuid references public.messages (id) on delete cascade,
  -- Put on the card itself.
  on_card    boolean not null default false,
  uploader   uuid not null references public.teams (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 120),
  mime       text not null,
  size       bigint not null check (size > 0),
  width      int check (width between 1 and 20000),
  height     int check (height between 1 and 20000),
  -- The bytes have arrived and were checked.
  ready      boolean not null default false,
  created_at timestamptz not null default now()
);
create index files_channel_idx on public.files (channel_id) where on_card;
create index files_message_idx on public.files (message_id) where message_id is not null;
create index files_uploader_idx on public.files (uploader);
create index files_loose_idx on public.files (created_at) where message_id is null and not on_card;

create table public.file_trash (
  file_id    uuid primary key,
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.files enable row level security;
alter table public.file_trash enable row level security;
revoke all on public.files, public.file_trash from anon, authenticated;
grant select on public.files to authenticated;

-- One that is not sent yet is only its writer's.
create policy files_select on public.files
  for select to authenticated
  using (public.user_channel_access(channel_id) is not null
         and ((ready and (on_card or message_id is not null))
              or public.account_of(uploader) = auth.uid()));

-- Read with the row's own rule; write once, where start_file made the place.
create policy files_read on storage.objects
  for select to authenticated
  using (bucket_id = 'files'
         and exists (select 1 from public.files f where f.id::text = storage.objects.name));
create policy files_upload on storage.objects
  for insert to authenticated
  with check (bucket_id = 'files'
              and exists (select 1 from public.files f
                          where f.id::text = storage.objects.name and not f.ready
                            and public.account_of(f.uploader) = auth.uid()));

-- ── adding ────────────────────────────────────────────────────────────────
/* A place for one file: on a card, or for a message in a board's chat or a
   card's comments. */
create function public.start_file_as(p_user_id uuid, p_arg jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_card    uuid := nullif(p_arg->>'card_id', '')::uuid;
  v_board   uuid := nullif(p_arg->>'board_id', '')::uuid;
  v_on_card boolean := coalesce((p_arg->>'on_card')::boolean, false);
  v_mime    text := lower(coalesce(p_arg->>'mime', ''));
  v_size    bigint := coalesce((p_arg->>'size')::bigint, 0);
  v_name    text := left(btrim(regexp_replace(coalesce(p_arg->>'name', ''), '[[:cntrl:][:space:]\[\]()\\]+', ' ', 'g')), 120);
  v_channel public.channels%rowtype;
  v_access  text;
  v_id      uuid;
begin
  select * into v_channel from public.channels c
   where case when v_card is not null then c.kind = 'card' and c.card_id = v_card
              else c.kind = 'board' and c.board_id = v_board end;
  v_access := public.channel_access_of(v_channel.id, p_user_id);
  if v_access is null then
    perform public.orb_raise('NOT_FOUND', 'card or board not found, or no access', jsonb_build_object('entity', 'card'));
  end if;
  if v_access = 'read'
     or (v_on_card and public.account_board_access(v_channel.board_id, p_user_id) is distinct from 'edit') then
    perform public.orb_raise('READ_ONLY', 'read-only: you cannot add files here', jsonb_build_object('entity', 'board'));
  end if;
  if v_on_card and v_card is null then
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
$$;

/* The bytes are there: what arrived counts, not what was announced. */
create function public.finish_file_as(p_user_id uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_file public.files%rowtype;
  v_meta jsonb;
begin
  select * into v_file from public.files f
   where f.id = p_id and public.account_of(f.uploader) = p_user_id for update;
  if v_file.id is null or public.channel_access_of(v_file.channel_id, p_user_id) is null then
    perform public.orb_raise('NOT_FOUND', 'file not found', jsonb_build_object('entity', 'file'));
  end if;
  if not v_file.ready then
    select o.metadata into v_meta from storage.objects o where o.bucket_id = 'files' and o.name = p_id::text;
    if v_meta is null then
      perform public.orb_raise('VALIDATION', 'The file has not arrived', jsonb_build_object('entity', 'file'));
    end if;
    if (v_meta->>'size')::bigint > v_file.size or split_part(v_meta->>'mimetype', ';', 1) <> v_file.mime then
      perform public.orb_raise('VALIDATION', 'The file is not what was announced', jsonb_build_object('entity', 'file'));
    end if;
    update public.files set ready = true, size = greatest((v_meta->>'size')::bigint, 1) where id = p_id;
  end if;
  return jsonb_build_object('id', p_id, 'name', v_file.name, 'reference', format('[%s](file:%s)', v_file.name, p_id));
end;
$$;

/* Your own, or one on a card that you may edit. */
create function public.remove_file_as(p_user_id uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_file    public.files%rowtype;
  v_channel public.channels%rowtype;
begin
  select * into v_file from public.files where id = p_id;
  select * into v_channel from public.channels where id = v_file.channel_id;
  if v_file.id is null or public.channel_access_of(v_file.channel_id, p_user_id) is null then
    perform public.orb_raise('NOT_FOUND', 'file not found', jsonb_build_object('entity', 'file'));
  end if;
  if v_file.message_id is not null
     or not (public.account_of(v_file.uploader) = p_user_id
             or (v_file.on_card and public.account_board_access(v_channel.board_id, p_user_id) = 'edit')) then
    perform public.orb_raise('FORBIDDEN', 'you cannot remove this file', jsonb_build_object('entity', 'file'));
  end if;
  delete from public.files where id = p_id;
end;
$$;
revoke all on function public.start_file_as(uuid, jsonb), public.finish_file_as(uuid, uuid),
  public.remove_file_as(uuid, uuid) from public, anon, authenticated;
grant execute on function public.start_file_as(uuid, jsonb), public.finish_file_as(uuid, uuid),
  public.remove_file_as(uuid, uuid) to service_role;

create function public.start_file(p_arg jsonb) returns uuid
language sql security definer set search_path = public
as $$ select public.start_file_as(auth.uid(), p_arg) $$;
create function public.finish_file(p_id uuid) returns jsonb
language sql security definer set search_path = public
as $$ select public.finish_file_as(auth.uid(), p_id) $$;
create function public.remove_file(p_id uuid) returns void
language sql security definer set search_path = public
as $$ select public.remove_file_as(auth.uid(), p_id) $$;
revoke all on function public.start_file(jsonb), public.finish_file(uuid), public.remove_file(uuid) from public, anon;
grant execute on function public.start_file(jsonb), public.finish_file(uuid), public.remove_file(uuid) to authenticated, service_role;

-- ── a message and its files ───────────────────────────────────────────────
create function public.message_files()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[] := '{}';
begin
  if new.deleted_at is null and new.body like '%](file:%' then
    select coalesce(array_agg(distinct m[1]::uuid), '{}') into v_ids
      from regexp_matches(new.body,
        '\]\(file:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'gi') m;
  end if;
  if cardinality(v_ids) > 5 then
    perform public.orb_raise('VALIDATION', 'At most 5 files in one message', jsonb_build_object('entity', 'message'));
  end if;
  if tg_op = 'UPDATE' then
    delete from public.files f where f.message_id = new.id and not f.id = any (v_ids);
  end if;
  if cardinality(v_ids) > 0 then
    update public.files f set message_id = new.id
     where f.id = any (v_ids) and f.message_id is null and not f.on_card and f.ready
       and f.channel_id = new.channel_id and f.uploader = new.author;
  end if;
  return null;
end;
$$;
create trigger messages_files
  after insert or update of body, deleted_at on public.messages
  for each row execute function public.message_files();

-- ── clearing away ─────────────────────────────────────────────────────────
create function public.file_to_trash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.file_trash (file_id) values (old.id) on conflict do nothing;
  return null;
end;
$$;
create trigger files_to_trash after delete on public.files
  for each row execute function public.file_to_trash();

/* Which objects to delete now. A day passes before one that was never sent goes. */
create function public.claim_file_trash()
returns setof uuid
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.files where message_id is null and (not on_card or not ready)
     and created_at < now() - interval '1 day';
  return query
    update public.file_trash t set claimed_at = now()
     where t.file_id in (
       select w.file_id from public.file_trash w
        where w.claimed_at is null or w.claimed_at < now() - interval '1 hour'
        order by w.created_at limit 100 for update skip locked)
    returning t.file_id;
end;
$$;
create function public.finish_file_trash(p_ids uuid[]) returns void
language sql security definer set search_path = public
as $$ delete from public.file_trash where file_id = any (p_ids) $$;
revoke all on function public.message_files(), public.file_to_trash(), public.claim_file_trash(),
  public.finish_file_trash(uuid[]) from public, anon, authenticated;
grant execute on function public.claim_file_trash(), public.finish_file_trash(uuid[]) to service_role;
