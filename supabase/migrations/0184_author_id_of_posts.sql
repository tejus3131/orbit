-- 0184: what an agent just wrote has the same author as in the lists.
-- post_conversation_message, post_board_message and add_comment answered with
-- the account; the lists, and their descriptions, say a person_id. Only the
-- answer changes, no row does.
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
                                  -- An agent knows people by their person, as the lists
                                  -- say them. The app compares with the account.
                                  'author_id', case when coalesce(current_setting('orbit.agent', true), '') = 'true'
                                                    then v_person else v_account end,
                                  'author_name', v_author,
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
