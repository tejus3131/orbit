-- A name inside a [name](card:<id>) link is free text, and a bracket in it ends
-- the link early. This writes the same form as src/lib/reference-label.ts.
create function public.md_label(p_name text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(
    replace(replace(replace(replace(replace(replace(
      regexp_replace(p_name, '&(?=#?\w+;)', '&#38;', 'g'),
      '[', '&#91;'), ']', '&#93;'), '\', '&#92;'), '`', '&#96;'), '<', '&#60;'), '|', '&#124;'),
    '\s*\n\s*', ' ', 'g');
$$;
revoke all on function public.md_label(text) from public, anon, authenticated;

-- As in 0145, but the person's name and the card's title go through md_label.
create or replace function public.log_board_mentions(p_body text, p_where text, p_board_id uuid, p_card_id uuid default null::uuid, p_source_id uuid default null::uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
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
  select coalesce(nullif(a.display_name, ''), split_part(a.email, '@', 1))
    into v_actor_name
    from public.accounts a
   where a.id = v_actor;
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
        '[@' || public.md_label(v_actor_name) || '](team:' || v_person || ') mentioned this board in the [a board](board:' || p_board_id || '?m=' || p_source_id || ') chat'
      when 'comment' then
        '[@' || public.md_label(v_actor_name) || '](team:' || v_person || ') mentioned this board in a comment on [#' || public.md_label(coalesce(v_card_title, 'a card')) || '](card:' || p_card_id || '?c=' || p_source_id || ')'
      else
        '[@' || public.md_label(v_actor_name) || '](team:' || v_person || ') mentioned this board in [#' || public.md_label(coalesce(v_card_title, 'a card')) || '](card:' || p_card_id || '?e=description)'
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
