-- 0183: an agent in direct messages and channels, where its person allows it.
--
-- 0181 shut agents out in one place. That stays: channel_access_of still says
-- no, unless this very call is one of the conversation tools, and the
-- connection was given that tool for that workspace by name. Search, updates,
-- notifications and every other tool still see nothing of private talk. A
-- connection from before permission lists, which may do everything else, was
-- never asked about this, so it is kept out as well.

/* The workspaces whose conversations this call may touch. */
create function public.agent_talk_in(p_op text, p_scope uuid[], p_ws_ops jsonb)
returns uuid[]
language sql
immutable
set search_path = public
as $$
  select coalesce(array_agg(w.key::uuid), '{}')
    from jsonb_each(case when jsonb_typeof(p_ws_ops) = 'object' then p_ws_ops else '{}'::jsonb end) w
   where w.key <> '*'
     and w.value ? case
           when p_op in ('list_conversations', 'get_conversation', 'list_conversation_messages', 'post_conversation_message', 'edit_conversation_message', 'delete_conversation_message', 'mark_conversation_read',
                         'set_conversation_level', 'open_direct_message', 'create_channel', 'update_channel', 'join_channel', 'set_channel_person') then p_op
           when p_op = 'get_files' then 'list_conversation_messages'
           when p_op in ('add_file', 'finish_file', 'remove_file') then 'post_conversation_message'
           -- No tool has this name.
           else '' end
     and public.mcp_scope_ok(p_scope, w.key::uuid)
$$;

create function public.agent_kept_out(p_workspace_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select public.agent_asks() and not coalesce(
    p_workspace_id::text = any (string_to_array(current_setting('orbit.agent_talk', true), ',')), false)
$$;
revoke all on function public.agent_talk_in(text, uuid[], jsonb), public.agent_kept_out(uuid) from public, anon;
grant execute on function public.agent_talk_in(text, uuid[], jsonb), public.agent_kept_out(uuid) to authenticated, service_role;

-- As in 0181 and 0182, but asking agent_kept_out.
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
    when public.agent_kept_out(c.workspace_id) then null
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

create or replace function public.talker_in(p_workspace_id uuid)
returns uuid
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_me uuid;
begin
  if not public.agent_kept_out(p_workspace_id) and public.user_workspace_role(p_workspace_id) is not null then
    v_me := public.person_of(p_workspace_id, auth.uid());
  end if;
  if v_me is null then
    perform public.orb_raise('NOT_FOUND', 'workspace not found or no access', jsonb_build_object('entity', 'workspace'));
  end if;
  return v_me;
end;
$$;

create or replace function public.my_conversations()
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
  where me.kind = 'person' and me.account_id = auth.uid() and not public.agent_kept_out(c.workspace_id)
    and case when c.kind = 'dm' then a.team_id is not null and (c.last_seq > 0 or st.team_id is not null or c.created_by = me.id)
             else a.team_id is not null or not c.private end
  order by c.kind, lower(c.name), c.id
$$;

create or replace function public.read_conversation(p_channel_id uuid, p_seq bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid;
begin
  if public.user_channel_access(p_channel_id) is null then return; end if;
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

-- ── files in them ────────────────────────────────────────────────────────
create or replace function public.mcp_may_file(p_channel public.channels, p_on_card boolean, p_scope uuid[], p_ws_ops jsonb)
returns boolean
language sql
stable
set search_path = public
as $$
  select public.mcp_scope_ok(p_scope, p_channel.workspace_id)
     and case when p_channel.kind in ('channel', 'dm') then not public.agent_kept_out(p_channel.workspace_id)
              else public.mcp_op_ok(p_ws_ops,
                     case when p_on_card then 'update_card'
                          when p_channel.kind = 'board' then 'post_board_message'
                          else 'add_comment' end, p_channel.workspace_id) end
$$;

create or replace function public.mcp_add_file(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_channel public.channels;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if num_nonnulls(p_arg->>'card_id', p_arg->>'board_id', p_arg->>'conversation_id') <> 1 then
    perform public.orb_raise('VALIDATION', 'give one of card_id, board_id and conversation_id', jsonb_build_object('entity', 'file'));
  end if;
  select * into v_channel from public.channels c
   where (c.kind = 'card' and c.card_id = (p_arg->>'card_id')::uuid)
      or (c.kind = 'board' and c.board_id = (p_arg->>'board_id')::uuid)
      or (c.kind in ('channel', 'dm') and c.id = (p_arg->>'conversation_id')::uuid);
  if v_channel.id is null then
    perform public.orb_raise('NOT_FOUND', 'card, board or conversation not found, or no access', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_may_file(v_channel, coalesce((p_arg->>'on_card')::boolean, false), p_scope, p_ws_ops) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('file_id', public.start_file(
    (p_arg - 'conversation_id') || case when p_arg->>'conversation_id' is null then '{}'::jsonb
                                       else jsonb_build_object('channel_id', p_arg->>'conversation_id') end)));
end;
$$;

create or replace function public.mcp_get_files(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if (p_arg->>'card_id' is null) = (p_arg->'file_ids' is null) then
    perform public.orb_raise('VALIDATION', 'give card_id or file_ids, not both', jsonb_build_object('entity', 'file'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object(
             'file_id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size, 'card_id', c.card_id,
             'message_id', f.message_id, 'on_card', f.on_card, 'created_at', f.created_at) order by f.created_at, f.id)
      from public.files f join public.channels c on c.id = f.channel_id
     where f.ready
       and case when p_arg->'file_ids' is null then c.card_id = (p_arg->>'card_id')::uuid
                else f.id in (select e::uuid from jsonb_array_elements_text(p_arg->'file_ids') e) end
       -- Those of a conversation are shown by channel_access_of, or not at all.
       and public.mcp_scope_ok(p_scope, c.workspace_id)
       and (c.kind in ('channel', 'dm') or public.mcp_op_ok(p_ws_ops, 'get_cards', c.workspace_id))), '[]'::jsonb)));
end;
$$;

-- ── the tools ────────────────────────────────────────────────────────────
/* The caller, and that this tool was ticked in at least one workspace. What is
   in the others then simply does not exist for it. */
create function public.agent_talk_check(p_user_id uuid)
returns void
language plpgsql
set search_path = public
as $$
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if public.agent_asks() and coalesce(current_setting('orbit.agent_talk', true), '') = '' then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection was not given that permission for direct messages and channels', jsonb_build_object('entity', 'connection'));
  end if;
end;
$$;

/* One conversation as a tool shows it. */
create function public.conversation_json(p_row jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'conversation_id', p_row->'id', 'workspace_id', p_row->'workspace_id',
    'kind', case p_row->>'kind' when 'dm' then 'direct_message' else 'channel' end,
    'name', p_row->'name', 'topic', nullif(p_row->>'topic', ''),
    'private', nullif((p_row->>'private')::boolean and p_row->>'kind' = 'channel', false),
    'archived', nullif((p_row->>'archived')::boolean, false),
    'joined', p_row->'joined', 'your_access', p_row->'access', 'level', p_row->'level',
    'unread', p_row->'unread', 'last_seq', p_row->'last_seq', 'last_message_at', p_row->'last_at',
    'people', (select jsonb_agg(jsonb_build_object('person_id', x->'person_id', 'name', x->'name')) from jsonb_array_elements(
                 case when jsonb_typeof(p_row->'people') = 'array' then p_row->'people' else '[]'::jsonb end) x)))
$$;

create function public.mcp_list_conversations(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_limit   int := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_cur     text := nullif(p_arg->>'cursor', '');
  v_cur_id  uuid := public.mcp_cursor_id(v_cur);
  v_cur_key text := public.mcp_cursor_key(v_cur);
  v_rows    jsonb[];
begin
  perform public.agent_talk_check(p_user_id);
  if v_cur is not null and (v_cur_id is null or v_cur_key is null) then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  select array_agg(x.row order by x.at desc, x.id desc) into v_rows from (
    select to_jsonb(c) as row, coalesce(extract(epoch from c.last_at), 0) as at, c.id
      from public.my_conversations() c
     where (p_arg->>'workspace_id' is null or c.workspace_id = (p_arg->>'workspace_id')::uuid)
       and (c.joined or coalesce((p_arg->>'open_channels')::boolean, false))
       and (c.unread > 0 or not coalesce((p_arg->>'unread_only')::boolean, false))
       and (v_cur is null or (coalesce(extract(epoch from c.last_at), 0), c.id) <= (v_cur_key::numeric, v_cur_id))
     order by 2 desc, c.id desc limit v_limit + 1) x;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((select jsonb_agg(public.conversation_json(r) order by n)
                         from unnest(v_rows) with ordinality u(r, n) where n <= v_limit), '[]'::jsonb),
    'next_cursor', coalesce(extract(epoch from (v_rows[v_limit + 1]->>'last_at')::timestamptz), 0)::text
                   || '|' || (v_rows[v_limit + 1]->>'id')));
end;
$$;

create function public.mcp_get_conversation(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_row jsonb;
begin
  perform public.agent_talk_check(p_user_id);
  select to_jsonb(c) into v_row from public.my_conversations() c where c.id = (p_arg->>'conversation_id')::uuid;
  if v_row is null then
    perform public.orb_raise('NOT_FOUND', 'conversation not found or no access', jsonb_build_object('entity', 'channel'));
  end if;
  return jsonb_build_object('ok', true, 'data', public.conversation_json(v_row) || jsonb_build_object(
    'people', coalesce((select jsonb_agg(jsonb_build_object('person_id', t.id, 'name', t.name,
                                 'manages', nullif(a.access = 'manage', false)) order by t.name, t.id)
                          from public.channel_access a join public.teams t on t.id = a.team_id
                         where a.channel_id = (p_arg->>'conversation_id')::uuid), '[]'::jsonb)));
end;
$$;

create function public.mcp_list_conversation_messages(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_id    uuid := (p_arg->>'conversation_id')::uuid;
  v_limit int := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  -- 1 reads forward from the oldest, -1 back from the newest.
  v_dir   int := case coalesce(nullif(p_arg->>'order', ''), 'oldest') when 'oldest' then 1 when 'newest' then -1 end;
  v_cur   text := nullif(p_arg->>'cursor', '');
  v_rows  jsonb[];
begin
  perform public.agent_talk_check(p_user_id);
  if public.user_channel_access(v_id) is null or not exists (
    select 1 from public.channels c where c.id = v_id and c.kind in ('channel', 'dm')) then
    perform public.orb_raise('NOT_FOUND', 'conversation not found or no access', jsonb_build_object('entity', 'channel'));
  end if;
  if v_dir is null then
    perform public.orb_raise('VALIDATION', 'order must be oldest or newest');
  end if;
  if v_cur is not null and public.mcp_cursor_int(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  select array_agg(x.row order by (x.row->>'seq')::bigint * v_dir) into v_rows from (
    select jsonb_build_object(
             'id', m.id, 'author_id', m.author, 'body', m.body, 'seq', m.seq, 'created_at', m.created_at,
             'author_name', t.name, 'edited', nullif(m.edited_at is not null, false),
             'agent', nullif(m.agent, false), 'connection_name', m.connection_name, 'reply_to', m.reply_to) as row
      from public.messages m left join public.teams t on t.id = m.author
     where m.channel_id = v_id and m.deleted_at is null
       and (v_cur is null or m.seq * v_dir >= public.mcp_cursor_int(v_cur) * v_dir)
     order by m.seq * v_dir limit v_limit + 1) x;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((select jsonb_agg(r order by n) from unnest(v_rows) with ordinality u(r, n) where n <= v_limit), '[]'::jsonb),
    'next_cursor', (v_rows[v_limit + 1]->>'seq') || '|' || (v_rows[v_limit + 1]->>'id')));
end;
$$;

create function public.mcp_post_conversation_message(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_sent jsonb;
begin
  perform public.agent_talk_check(p_user_id);
  if not exists (select 1 from public.channels c where c.id = (p_arg->>'conversation_id')::uuid and c.kind in ('channel', 'dm')) then
    perform public.orb_raise('NOT_FOUND', 'conversation not found or no access', jsonb_build_object('entity', 'channel'));
  end if;
  v_sent := public.post_message((p_arg->>'conversation_id')::uuid, p_arg->>'body',
    nullif(p_arg->>'client_op', '')::uuid, nullif(p_arg->>'reply_to', '')::uuid);
  return jsonb_build_object('ok', true,
    'data', jsonb_build_object('message_id', v_sent->'id', 'message', v_sent->'message'),
    'notifications', v_sent->'notifications');
end;
$$;

create function public.mcp_edit_conversation_message(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  perform public.agent_talk_check(p_user_id);
  perform public.edit_conversation_message((p_arg->>'message_id')::uuid, p_arg->>'body');
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('message_id', (p_arg->>'message_id')::uuid, 'edited', true));
end;
$$;

create function public.mcp_delete_conversation_message(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  perform public.agent_talk_check(p_user_id);
  if not exists (select 1 from public.messages m
                  where m.id = (p_arg->>'message_id')::uuid and m.board_id is null and m.deleted_at is null) then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
  perform public.delete_board_message((p_arg->>'message_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('message_id', (p_arg->>'message_id')::uuid, 'deleted', true));
end;
$$;

create function public.mcp_mark_conversation_read(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_seq bigint;
begin
  perform public.agent_talk_check(p_user_id);
  select c.last_seq into v_seq from public.my_conversations() c where c.id = (p_arg->>'conversation_id')::uuid and c.joined;
  if v_seq is null then
    perform public.orb_raise('NOT_FOUND', 'conversation not found or no access', jsonb_build_object('entity', 'channel'));
  end if;
  v_seq := least(v_seq, coalesce((p_arg->>'seq')::bigint, v_seq));
  perform public.read_conversation((p_arg->>'conversation_id')::uuid, v_seq);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('conversation_id', (p_arg->>'conversation_id')::uuid, 'read_to_seq', v_seq));
end;
$$;

create function public.mcp_set_conversation_level(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  perform public.agent_talk_check(p_user_id);
  if coalesce(p_arg->>'level', '') not in ('all', 'mentions_team', 'direct', 'none') then
    perform public.orb_raise('VALIDATION', 'level is all, mentions_team, direct or none');
  end if;
  perform public.set_conversation_level((p_arg->>'conversation_id')::uuid, p_arg->>'level');
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('conversation_id', (p_arg->>'conversation_id')::uuid, 'level', p_arg->'level'));
end;
$$;

create function public.mcp_open_direct_message(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  perform public.agent_talk_check(p_user_id);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('conversation_id',
    public.open_dm((p_arg->>'workspace_id')::uuid, public.people_in(p_arg))));
end;
$$;

create function public.mcp_create_channel(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  perform public.agent_talk_check(p_user_id);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('conversation_id',
    public.create_channel((p_arg->>'workspace_id')::uuid, p_arg->>'name',
      coalesce((p_arg->>'private')::boolean, false), coalesce(p_arg->>'topic', ''), public.people_in(p_arg))));
end;
$$;

create function public.mcp_update_channel(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  perform public.agent_talk_check(p_user_id);
  perform public.update_channel((p_arg->>'conversation_id')::uuid, p_arg->>'name', p_arg->>'topic', (p_arg->>'archived')::boolean);
  return (select jsonb_build_object('ok', true, 'data', jsonb_build_object('conversation_id', c.id, 'name', c.name,
                   'topic', c.topic, 'archived', c.archived_at is not null))
            from public.channels c where c.id = (p_arg->>'conversation_id')::uuid);
end;
$$;

create function public.mcp_join_channel(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  perform public.agent_talk_check(p_user_id);
  perform public.join_channel((p_arg->>'conversation_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('conversation_id', (p_arg->>'conversation_id')::uuid, 'joined', true));
end;
$$;

create function public.mcp_set_channel_person(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
  perform public.agent_talk_check(p_user_id);
  if coalesce(p_arg->>'access', '') not in ('post', 'manage', 'none') then
    perform public.orb_raise('VALIDATION', 'access is post, manage or none', jsonb_build_object('entity', 'channel'));
  end if;
  perform public.set_channel_person((p_arg->>'conversation_id')::uuid, (p_arg->>'person_id')::uuid, nullif(p_arg->>'access', 'none'));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('conversation_id', (p_arg->>'conversation_id')::uuid,
    'person_id', p_arg->'person_id', 'access', p_arg->'access'));
end;
$$;

create function public.people_in(p_arg jsonb)
returns uuid[]
language sql
immutable
set search_path = public
as $$
  select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(
    case when jsonb_typeof(p_arg->'person_ids') = 'array' then p_arg->'person_ids' else '[]'::jsonb end) x
$$;

do $$
declare
  f text;
begin
  foreach f in array array['list_conversations', 'get_conversation', 'list_conversation_messages', 'post_conversation_message', 'edit_conversation_message', 'delete_conversation_message', 'mark_conversation_read', 'set_conversation_level', 'open_direct_message', 'create_channel', 'update_channel', 'join_channel', 'set_channel_person'] loop
    execute format('revoke all on function public.mcp_%s(uuid, jsonb, uuid[], jsonb) from public, anon', f);
    execute format('grant execute on function public.mcp_%s(uuid, jsonb, uuid[], jsonb) to authenticated, service_role', f);
  end loop;
end;
$$;
revoke all on function public.agent_talk_check(uuid), public.conversation_json(jsonb), public.people_in(jsonb) from public, anon;
grant execute on function public.agent_talk_check(uuid), public.conversation_json(jsonb), public.people_in(jsonb) to authenticated, service_role;

-- ── the dispatcher, with the new tools ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.mcp_exec(p_user_id uuid, p_op text, p_arg jsonb DEFAULT '{}'::jsonb, p_workspace_ids uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb, p_token_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  -- The thin dispatcher (ADR-5): every op is a one-line dispatch to its
  -- per-op function — this head only prepares the shared session context.
  v_scope uuid[];
begin
  -- Agent provenance: every insert this function makes is agent-made.
  -- The BEFORE INSERT triggers on events / board_messages /
  -- card_comments / notifications read this transaction-local flag and
  -- stamp NEW.agent — future insert sites are marked automatically.
  -- Except a click in a panel (0164): that is the person, and only
  -- panel_click_exec says so.
  perform set_config('orbit.agent',
    case when current_setting('orbit.panel', true) = 'true' then '' else 'true' end, true);
  -- And which connection made them, read here: past the role switch below the
  -- tokens are out of reach.
  perform set_config('orbit.connection',
    coalesce((select t.name from public.api_tokens t where t.id = p_token_id), ''), true);
  perform set_config('orbit.connection_id', coalesce(p_token_id::text, ''), true);
  if p_user_id is null or not exists (select 1 from public.accounts where id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- A pending account is on its way out (0145): no agent acts for it.
  if exists (select 1 from public.account_deletions d where d.account_id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'this account is scheduled for deletion',
                             jsonb_build_object('entity', 'user'));
  end if;

  -- Become the PAT's user: everything below obeys RLS as the web UI does.
  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user_id, 'role', 'authenticated')::text,
    true
  );

  -- The connection's workspace boundary (0089, fail-closed):
  --   NULL       unrestricted: legacy tokens with no workspace_scope;
  --   {a, b}     only those workspaces;
  --   {}         NO workspace: a per-workspace token with only the
  --              account ("*") bucket.
  -- A legacy token (p_ws_ops null) that arrives with an empty array is
  -- read as NULL, so an edge function deployed before 0089 (which sent
  -- [] for "unrestricted") keeps working during the rollout window.
  v_scope := case
    when p_ws_ops is null and coalesce(cardinality(p_workspace_ids), 0) = 0 then null
    else coalesce(p_workspace_ids, '{}'::uuid[])
  end;

  -- Where this call may touch direct messages and channels (0183).
  perform set_config('orbit.agent_talk',
    array_to_string(public.agent_talk_in(p_op, v_scope, p_ws_ops), ','), true);

  -- A change to a card someone else is working on stops here (0166).
  perform public.assert_claim_held(p_op, p_arg, v_scope, p_ws_ops);

  case p_op
    -- ── reads ────────────────────────────────────────────────────────────
    when 'list_boards' then
      return public.mcp_list_boards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_board' then
      return public.mcp_get_board(p_user_id, p_arg, v_scope, p_ws_ops);

    -- Legacy shape kept so existing agent flows don't break silently:
    -- board + lists + cards + ALL messages in one payload. Unbounded —
    -- prefer get_board + get_cards + list_board_messages.
    when 'get_board_full' then
      return public.mcp_get_board_full(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_cards' then
      return public.mcp_get_cards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_card' then
      return public.mcp_get_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_board_messages' then
      return public.mcp_list_board_messages(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_card_events' then
      return public.mcp_get_card_events(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_comments' then
      return public.mcp_list_comments(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_me' then
      return public.mcp_get_me(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_user' then
      return public.mcp_get_user(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_workspace_members' then
      return public.mcp_list_workspace_members(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_pending_invites' then
      return public.mcp_list_pending_invites(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_me' then
      return public.mcp_update_me(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── workspaces ──────────────────────────────────────────────────────
    when 'list_workspaces' then
      return public.mcp_list_workspaces(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_teams' then
      return public.mcp_list_teams(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_notifications' then
      return public.mcp_list_notifications(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_notification_read' then
      return public.mcp_mark_notification_read(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_notification_unread' then
      return public.mcp_mark_notification_unread(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_all_notifications_read' then
      return public.mcp_mark_all_notifications_read(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'search' then
      return public.mcp_search(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_board' then
      return public.mcp_create_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_board' then
      return public.mcp_rename_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_board' then
      return public.mcp_delete_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'revive_board' then
      return public.mcp_revive_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_board' then
      return public.mcp_update_board(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── lists ───────────────────────────────────────────────────────────
    when 'create_list' then
      return public.mcp_create_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_list' then
      return public.mcp_rename_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_list' then
      return public.mcp_delete_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_list' then
      return public.mcp_update_list(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── cards ───────────────────────────────────────────────────────────
    when 'create_card' then
      return public.mcp_create_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_card' then
      return public.mcp_update_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'move_card' then
      return public.mcp_move_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_card' then
      return public.mcp_delete_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'claim_card' then
      return public.mcp_claim_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'claim_next_card' then
      return public.mcp_claim_next_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'release_card' then
      return public.mcp_release_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'add_card_link' then
      return public.mcp_add_card_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_card_link' then
      return public.mcp_remove_card_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'find_cards_by_link' then
      return public.mcp_find_cards_by_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'move_list' then
      return public.mcp_move_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_card_status' then
      return public.mcp_set_card_status(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_waiting_cards' then
      return public.mcp_list_waiting_cards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'ask_on_card' then
      return public.mcp_ask_on_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'finish_card' then
      return public.mcp_finish_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_updates' then
      return public.mcp_get_updates(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'answer_card_question' then
      return public.mcp_answer_card_question(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_notes' then
      return public.mcp_get_notes(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_notes' then
      return public.mcp_set_notes(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'append_note' then
      return public.mcp_append_note(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'resolve_card' then
      return public.mcp_resolve_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'unresolve_card' then
      return public.mcp_unresolve_card(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── comments + board chat ────────────────────────────────────────────
    when 'add_comment' then
      return public.mcp_add_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'edit_comment' then
      return public.mcp_edit_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_comment' then
      return public.mcp_delete_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'post_board_message' then
      return public.mcp_post_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'edit_board_message' then
      return public.mcp_edit_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_board_message' then
      return public.mcp_delete_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_workspace' then
      return public.mcp_create_workspace(p_user_id, p_arg, v_scope, p_ws_ops, p_token_id);

    when 'invite_member' then
      return public.mcp_invite_member(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_team' then
      return public.mcp_create_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_team' then
      return public.mcp_update_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'add_team_member' then
      return public.mcp_add_team_member(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_team_member' then
      return public.mcp_remove_team_member(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── tags ─────────────────────────────────────────────────────────────
    when 'list_tags' then
      return public.mcp_list_tags(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_tag' then
      return public.mcp_create_tag(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_tag' then
      return public.mcp_rename_tag(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'merge_tags' then
      return public.mcp_merge_tags(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── mention access flow ─────────────────────────────────────────────
    when 'check_mention_access' then
      return public.mcp_check_mention_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'grant_board_access' then
      return public.mcp_grant_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'request_board_access' then
      return public.mcp_request_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'resolve_access_request' then
      return public.mcp_resolve_access_request(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── status ───────────────────────────────────────────────────────────
    when 'set_status' then
      return public.mcp_set_status(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'change_board_access' then
      return public.mcp_change_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_chat_level' then
      return public.mcp_set_chat_level(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_workspace' then
      return public.mcp_update_workspace(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_member_role' then
      return public.mcp_update_member_role(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'revoke_invite' then
      return public.mcp_revoke_invite(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_team' then
      return public.mcp_delete_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'reinstate_team' then
      return public.mcp_reinstate_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_team_member_role' then
      return public.mcp_set_team_member_role(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_work_hours' then
      return public.mcp_set_work_hours(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'save_status_preset' then
      return public.mcp_save_status_preset(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_status_preset' then
      return public.mcp_delete_status_preset(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'add_file' then
      return public.mcp_add_file(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'finish_file' then
      return public.mcp_finish_file(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_files' then
      return public.mcp_get_files(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_file' then
      return public.mcp_remove_file(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── direct messages and channels ────────────────────────────────────
    when 'list_conversations' then
      return public.mcp_list_conversations(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_conversation' then
      return public.mcp_get_conversation(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_conversation_messages' then
      return public.mcp_list_conversation_messages(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'post_conversation_message' then
      return public.mcp_post_conversation_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'edit_conversation_message' then
      return public.mcp_edit_conversation_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_conversation_message' then
      return public.mcp_delete_conversation_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_conversation_read' then
      return public.mcp_mark_conversation_read(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_conversation_level' then
      return public.mcp_set_conversation_level(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'open_direct_message' then
      return public.mcp_open_direct_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_channel' then
      return public.mcp_create_channel(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_channel' then
      return public.mcp_update_channel(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'join_channel' then
      return public.mcp_join_channel(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_channel_person' then
      return public.mcp_set_channel_person(p_user_id, p_arg, v_scope, p_ws_ops);

    else
      perform public.orb_raise('VALIDATION', 'unknown op', jsonb_build_object('op', p_op));
  end case;
end;
$function$;
