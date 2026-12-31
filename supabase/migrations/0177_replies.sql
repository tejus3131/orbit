-- 0177: a message can answer another one (ADR-0051).
--
-- messages.reply_to is there since 0144 and nothing wrote it. Now posting takes
-- it, the database checks that both are in one conversation, and whoever wrote
-- the answered message is told once: "reply", or "mention" when they are also
-- named. Everything new is optional, so the app and the MCP server of before
-- keep working.

alter table public.events drop constraint events_notice_kind;
alter table public.events add constraint events_notice_kind check (
  audience = 'board' or kind in (
    'mention', 'reply', 'assignment', 'comment', 'chat', 'invite',
    'access_request', 'access_provided', 'access_denied', 'access_granted', 'access_revoked',
    'role_changed', 'team_added', 'team_removed', 'workspace_purged',
    'member_joined', 'member_left', 'waiting', 'finished'));

-- For the foreign key, and for finding the answers to a message.
create index messages_reply_to_idx on public.messages (reply_to) where reply_to is not null;

-- 0144, plus the check on reply_to.
create or replace function public.set_message_place()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'UPDATE' and new.channel_id is distinct from old.channel_id then
    raise exception 'messages.channel_id cannot change'
      using errcode = 'insufficient_privilege';
  end if;
  select c.workspace_id, c.board_id, c.card_id
    into new.workspace_id, new.board_id, new.card_id
  from public.channels c
  where c.id = new.channel_id;
  -- An answer stays in its conversation, and what it answers is settled when it
  -- is sent. (Null: the answered row is gone for good, by its foreign key.)
  if new.reply_to is not null
     and (tg_op = 'INSERT' or new.reply_to is distinct from old.reply_to)
     and (tg_op = 'UPDATE' or not exists (
       select 1 from public.messages q
       where q.id = new.reply_to and q.channel_id = new.channel_id)) then
    raise exception 'messages.reply_to must name a message of the same conversation'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$function$;

-- What an answer shows of the message it answers. A deleted one gives no text.
-- Runs as the caller: a row they cannot read gives null.
create function public.message_quote(p_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'id', q.id,
    'user_id', public.account_of(q.author),
    'agent', q.agent,
    'body', case when q.deleted_at is null then left(q.body, 400) else '' end,
    'deleted', q.deleted_at is not null)
  from public.messages q where q.id = p_id
$$;
revoke all on function public.message_quote(uuid) from public, anon;
grant execute on function public.message_quote(uuid) to authenticated, service_role;

-- ── posting ───────────────────────────────────────────────────────────────
-- One more optional argument. The old one goes, or a call with three would fit both.
drop function public.post_message(uuid, text, uuid);
create function public.post_message(p_channel_id uuid, p_body text, p_client_op uuid DEFAULT NULL::uuid, p_reply_to uuid DEFAULT NULL::uuid)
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
      'reply_to: no such ' || case v_where when 'chat' then 'message in this board chat' else 'comment on this card' end,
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
revoke all on function public.post_message(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.post_message(uuid, text, uuid, uuid) to authenticated, service_role;

create or replace function public.mcp_add_comment(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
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
    p_arg->>'body', nullif(p_arg->>'client_op', '')::uuid, nullif(p_arg->>'reply_to', '')::uuid);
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

create or replace function public.mcp_post_board_message(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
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
    p_arg->>'body', nullif(p_arg->>'client_op', '')::uuid, nullif(p_arg->>'reply_to', '')::uuid);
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

-- ── who is told ───────────────────────────────────────────────────────────
drop function public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[]);
create function public.notify_chat_mentions(p_actor_id uuid, p_board_id uuid, p_card_id uuid, p_body text, p_followers uuid[] DEFAULT '{}'::uuid[], p_quoted uuid DEFAULT NULL::uuid, p_href text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_all     boolean;
  v_targets uuid[];
  v_replied uuid[];
  v_quiet   uuid[];
  v_ws      uuid;
  v_rows    jsonb;
begin
  -- The acting user is the JWT subject (ADR-5).
  if not public.mcp_caller_ok(p_actor_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The click target must belong to the board the mention is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;

  select b.workspace_id into v_ws from public.boards b where b.id = p_board_id;
  if v_ws is null then
    return jsonb_build_object('loud', '[]'::jsonb, 'quiet', '[]'::jsonb,
                               'withheld_users', '[]'::jsonb,
                               'withheld_teams', '[]'::jsonb);
  end if;

  v_all := exists (select 1 from public.parse_mentions(p_body) pm where pm.kind = 'all');

  -- The audience (a pure read — WITH is safe on the read side):
  -- workspace members who can see the board, minus the author (whose
  -- agent's message they do hear about, untold_actor). The loud
  -- and quiet target sets are resolved in ONE statement (a WITH is
  -- scoped to a single query).
  with
    mentioned as (
      select distinct pm.ref from public.parse_mentions(p_body) pm
      join public.teams t on t.id = pm.ref and t.kind = 'person'
      where pm.kind = 'team'
    ),
    mentioned_teams as (
      select distinct pm.ref from public.parse_mentions(p_body) pm
      join public.teams t on t.id = pm.ref and t.kind <> 'person'
      where pm.kind = 'team'
    ),
    audience as (
      select wm.user_id as uid
      from public.workspace_members wm
      where wm.workspace_id = v_ws
        and wm.user_id is distinct from public.untold_actor(p_actor_id)
        -- the recipient probe answers exactly the board-visibility rules
        and public.user_board_access_for(p_board_id, wm.user_id) is not null
    ),
    resolved as (
      select a.uid,
             exists (select 1 from public.team_members tm
                     join mentioned m on m.ref = tm.team_id
                     where tm.user_id = a.uid) as is_direct,
             exists (select 1 from public.team_members tm
                     join mentioned_teams mt on mt.ref = tm.team_id
                     where tm.user_id = a.uid) as is_team,
             a.uid is not distinct from p_quoted as is_quoted,
             -- The level (the app's chatLevelFor): the audience member's
             -- saved pref through chat_audience_level (0110) — a saved
             -- pref always wins; the default rides follower status.
             coalesce(public.chat_audience_level(p_board_id, p_card_id, a.uid),
                      case when a.uid = any (coalesce(p_followers, '{}'::uuid[]))
                           then 'all' else 'mentions_team' end) as level
      from audience a
    )
  select coalesce(array_agg(r.uid order by r.uid) filter (where r.level <> 'none'
                     and (r.is_direct or (not r.is_quoted
                       and (v_all or (r.is_team and r.level in ('mentions_team', 'all')))))),
                  '{}'::uuid[]),
         -- Being answered is meant for one person, so it counts like being
         -- named: only "none" keeps it out. Whoever is named hears of that
         -- instead, and nobody hears twice.
         coalesce(array_agg(r.uid order by r.uid) filter (where r.level <> 'none'
                     and r.is_quoted and not r.is_direct),
                  '{}'::uuid[]),
         coalesce(array_agg(r.uid order by r.uid) filter (where r.level = 'all'
                     and not (r.is_direct or v_all or r.is_team or r.is_quoted)),
                  '{}'::uuid[])
  into v_targets, v_replied, v_quiet
  from resolved r;

  -- The withheld report: mentioned people who cannot see the board,
  -- and mentioned teams with no accessible member at all.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.ref, 'name', coalesce(x.name, 'someone'))
           order by x.ref), '[]'::jsonb)
  into v_rows
  from (
    select distinct t.account_id as ref,
           -- The name only for a workspace the caller belongs to.
           case when exists (
             select 1 from public.workspace_members me
             where me.user_id = p_actor_id and me.workspace_id = t.workspace_id
           ) then t.name end as name
    from public.parse_mentions(p_body) pm
    join public.teams t on t.id = pm.ref and t.kind = 'person'
    where pm.kind = 'team' and t.account_id is not null and t.account_id <> p_actor_id
  ) x
  where public.account_board_access(p_board_id, x.ref) is null;

  return jsonb_build_object(
    'loud', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', x.t, 'kind', x.kind, 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'subject_id', null, 'subject_team_id', null,
               -- Whoever is answered lands on the answer itself.
               'href', case when x.t = p_quoted then p_href end,
               'body', left(coalesce(p_body, ''), 200))
             order by x.t)
      from (select t, 'mention' as kind from unnest(v_targets) as t
            union all
            select t, 'reply' from unnest(v_replied) as t) x), '[]'::jsonb),
    'quiet', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t, 'kind', 'chat', 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'subject_id', null, 'subject_team_id', null,
               'body', left(coalesce(p_body, ''), 200))
             order by t)
      from unnest(v_quiet) as t), '[]'::jsonb),
    'withheld_users', v_rows,
    'withheld_teams', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.ref, 'name', coalesce(te.name, 'a team')) order by x.ref)
      from (select distinct ref from public.parse_mentions(p_body) pm
            where pm.kind = 'team'
              and not exists (select 1 from public.teams pt
                              where pt.id = pm.ref and pt.kind = 'person')) x
      left join public.teams te on te.id = x.ref
        -- Same visibility restatement for the team's name (the teams
        -- policy: a member of its workspace): a team the caller
        -- cannot see reads as 'a team'.
        and exists (
          select 1 from public.workspace_members me
          where me.user_id = p_actor_id
            and me.workspace_id = te.workspace_id
        )
      -- A team is withheld when NO member of it can see the board.
      where not exists (
        select 1 from public.team_members tm
        where tm.team_id = x.ref
          and public.account_board_access(p_board_id, tm.user_id) is not null
      )
    ), '[]'::jsonb));

end;
$function$;
revoke all on function public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[], uuid, text) from public, anon, authenticated;
grant execute on function public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[], uuid, text) to service_role;

create or replace function public.notify_board_message_mentions(p_message_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_body     text;
  v_quoted   uuid;
  v_res      jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select m.board_id, m.body,
         -- Whose message this answers. Two agents of one person, or one agent
         -- answering itself, is not news to that person.
         case when q.agent and m.agent and q.author = m.author then null
              else public.account_of(q.author) end
  into v_board_id, v_body, v_quoted
  from public.messages m
  left join public.messages q on q.id = m.reply_to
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

  v_res := public.notify_chat_mentions(auth.uid(), v_board_id, null, v_body, '{}'::uuid[],
    v_quoted, '/b/' || v_board_id || '?chat=' || p_message_id);

  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select (r->>'user_id')::uuid, r->>'kind', null, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200), r->>'href'
  from jsonb_array_elements(coalesce(v_res->'loud', '[]'::jsonb)
                            || coalesce(v_res->'quiet', '[]'::jsonb)) as r
    ) as x(user_id, kind, card_id, board_id, actor_id, body, href)));

  return jsonb_build_object(
    'loud', v_res->'loud',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$function$;

create or replace function public.notify_comment_mentions(p_comment_id uuid)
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
  v_quoted    uuid;
  v_res       jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select cm.card_id, cm.board_id, cm.body,
         -- Whose message this answers. Two agents of one person, or one agent
         -- answering itself, is not news to that person.
         case when q.agent and cm.agent and q.author = cm.author then null
              else public.account_of(q.author) end
  into v_card_id, v_board_id, v_body, v_quoted
  from public.messages cm
  left join public.messages q on q.id = cm.reply_to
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

  v_res := public.notify_chat_mentions(auth.uid(), v_board_id, v_card_id, v_body, v_followers,
    v_quoted, '/b/' || v_board_id || '?card=' || v_card_id || '&tab=comments&comment=' || p_comment_id);

  -- The rows the comment justifies, from the resolver's own sets.
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select (r->>'user_id')::uuid, r->>'kind', v_card_id, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200), r->>'href'
  from jsonb_array_elements(coalesce(v_res->'loud', '[]'::jsonb)
                            || coalesce(v_res->'quiet', '[]'::jsonb)) as r
    ) as x(user_id, kind, card_id, board_id, actor_id, body, href)));

  return jsonb_build_object(
    'loud', v_res->'loud',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$function$;

-- ── reading: agents, live updates and catching up ─────────────────────────
create or replace function public.mcp_list_comments(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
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
  -- 1 reads forward from the oldest, -1 back from the newest.
  v_dir int := case coalesce(nullif(p_arg->>'order', ''), 'oldest') when 'oldest' then 1 when 'newest' then -1 end;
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
  if v_dir is null then
    perform public.orb_raise('VALIDATION', 'order must be oldest or newest');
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
        'created_at', p.created_at,
        'author_name', (select t.name from public.teams t where t.id = p.author),
        'edited', nullif(p.edited_at is not null, false), 'agent', nullif(p.agent, false),
        'connection_name', p.connection_name, 'reply_to', p.reply_to
      ) order by p.seq * v_dir, p.id)
      from (
        select cm.id, cm.body, cm.author, cm.seq, cm.edited_at, cm.created_at, cm.agent, cm.connection_name, cm.reply_to
        from public.messages cm
        where cm.card_id = v_card_id
          and cm.deleted_at is null
          and (v_cur_key is null or (cm.seq * v_dir, cm.id) >= (v_cur_key::bigint * v_dir, v_cur_id))
        order by cm.seq * v_dir, cm.id
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select cm.seq::text || '|' || cm.id::text
      from public.messages cm
      where cm.card_id = v_card_id
        and cm.deleted_at is null
        and (v_cur_key is null or (cm.seq * v_dir, cm.id) >= (v_cur_key::bigint * v_dir, v_cur_id))
      order by cm.seq * v_dir, cm.id
      offset v_limit limit 1
    )
  ));

end;
$function$;

create or replace function public.mcp_list_board_messages(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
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
  -- 1 reads forward from the oldest, -1 back from the newest.
  v_dir int := case coalesce(nullif(p_arg->>'order', ''), 'oldest') when 'oldest' then 1 when 'newest' then -1 end;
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
  if v_dir is null then
    perform public.orb_raise('VALIDATION', 'order must be oldest or newest');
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
        'created_at', p.created_at,
        'author_name', (select t.name from public.teams t where t.id = p.author),
        'edited', nullif(p.edited_at is not null, false), 'agent', nullif(p.agent, false),
        'connection_name', p.connection_name, 'reply_to', p.reply_to
      ) order by p.seq * v_dir, p.id)
      from (
        select m.id, m.author, m.body, m.seq, m.edited_at, m.created_at, m.agent, m.connection_name, m.reply_to
        from public.messages m
        where m.board_id = v_board_id and m.card_id is null
          and m.deleted_at is null
          and (v_cur_key is null or (m.seq * v_dir, m.id) >= (v_cur_key::bigint * v_dir, v_cur_id))
        order by m.seq * v_dir, m.id
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select m.seq::text || '|' || m.id::text
      from public.messages m
      where m.board_id = v_board_id and m.card_id is null
        and m.deleted_at is null
        and (v_cur_key is null or (m.seq * v_dir, m.id) >= (v_cur_key::bigint * v_dir, v_cur_id))
      order by m.seq * v_dir, m.id
      offset v_limit limit 1
    )
  ));

end;
$function$;

create or replace function public.mcp_get_updates(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_me    uuid := nullif(current_setting('orbit.connection_id', true), '')::uuid;
  v_limit int := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_after bigint;
  v_done  bigint;
  v_at    bigint;
  v_mine  uuid[];
  v_items jsonb;
  v_last  bigint;
  v_more  boolean;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if coalesce(p_arg->>'done', '') !~ '^[0-9]{0,18}$' or coalesce(p_arg->>'after', '') !~ '^[0-9]{0,18}$' then
    perform public.orb_raise('VALIDATION', 'done and after take a position that get_updates returned');
  end if;
  v_done := nullif(p_arg->>'done', '')::bigint;
  v_after := nullif(p_arg->>'after', '')::bigint;
  v_at := public.connection_read(v_me, v_done);
  v_after := coalesce(v_after, v_at);

  select coalesce(array_agg(distinct coalesce(e.card_id, (e.detail->>'card_id')::uuid)), '{}') into v_mine
  from public.events e
  where e.connection_id = v_me and e.audience = 'board' and e.created_at > now() - interval '30 days';

  with my_boards as (
    select b.id, b.name from public.boards b
    where b.retired_at is null and public.mcp_scope_ok(p_scope, b.workspace_id)
      and public.mcp_op_ok(p_ws_ops, 'get_cards', b.workspace_id)
  ), my_teams as (
    select tm.team_id::text as id from public.team_members tm where tm.user_id = p_user_id
  ), found as (
    select e.id, e.created_at, e.agent, e.connection_name, e.actor_id, e.board_id, b.name as board_name,
           coalesce(e.card_id, (e.detail->>'card_id')::uuid) as card_id,
           case e.kind when 'comment.created' then 'comment' when 'assignees' then 'assigned' else e.kind end as kind,
           case when e.kind = 'comment.created' then e.entity_id end as comment_id,
           case when e.kind in ('mention', 'reply') then e.detail->>'body'
                when e.kind in ('moved', 'renamed') then e.detail->>'to' end as said
    from my_boards b
    join public.events e on e.board_id = b.id
    where (v_after is null or e.id > v_after) and e.created_at > now() - interval '30 days'
      and (v_after is not null or e.created_at > now() - interval '7 days')
      -- Ids are given out before a write lands. A moment's wait, so that one
      -- landing late is not passed over for good.
      and e.created_at < clock_timestamp() - interval '1 second'
      and e.connection_id is distinct from v_me
      and case e.audience
        when 'board' then
          (not e.agent and coalesce(e.card_id, (e.detail->>'card_id')::uuid) = any (v_mine)
            and e.kind in ('comment.created', 'moved', 'renamed', 'description', 'priority', 'resolved', 'unresolved', 'released'))
          or (e.kind = 'assignees' and exists (
                select 1 from jsonb_array_elements(e.detail->'added') a join my_teams t on t.id = a->>'id'))
        when 'inbox' then
          -- On a card of its own the comment itself is above.
          e.kind in ('mention', 'reply') and not coalesce(e.card_id = any (v_mine), false) and exists (
            select 1 from public.notifications n where n.event_id = e.id and n.account_id = p_user_id)
        else false end
    order by e.id
    limit v_limit + 1
  ), page as (select f.* from found f order by f.id limit v_limit)
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'kind', case when q.q is not null then 'answer' else p.kind end,
           'card_id', c.id, 'card_number', c.number, 'card_title', c.title,
           'board_id', p.board_id, 'board_name', p.board_name,
           'comment_id', p.comment_id,
           'question', q.q->'question',
           'body', case when q.q is not null then q.q->>'answer'
                        when p.comment_id is not null then left(m.body, 500) else p.said end,
           'actor_name', actor.name, 'agent', p.agent, 'connection_name', p.connection_name,
           'resolved', case when c.resolved_at is not null then true end,
           'created_at', p.created_at)) order by p.id) filter (where p.comment_id is null or m.id is not null), '[]'::jsonb),
         max(p.id), (select count(*) > v_limit from found)
  into v_items, v_last, v_more
  from page p
  left join public.cards c on c.id = p.card_id
  left join public.teams actor on actor.id = p.actor_id
  -- A comment as it reads now; one that was deleted is not news.
  left join public.messages m on m.id = p.comment_id and m.deleted_at is null
  left join lateral (
    select t.q from jsonb_array_elements(c.questions) t(q)
    where t.q->>'comment_id' = p.comment_id::text limit 1) q on p.comment_id is not null;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', v_items,
    'position', coalesce(v_last, v_after, 0)::text,
    'more', v_more));
end;
$function$;

create or replace function public.rt_board_broadcast_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      'connection_name', new.connection_name,
      'edited_at',    new.edited_at,
      'created_at',   new.created_at
    ) || case when v_card is null then '{}'::jsonb
              else jsonb_build_object('card_id', v_card) end
      || case when new.reply_to is null then '{}'::jsonb
              else jsonb_build_object('quote', public.message_quote(new.reply_to)) end;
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
$function$;

create or replace function public.changes_since_board(p_board_id uuid, p_since_rev bigint, p_limit integer DEFAULT 200)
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
            'column_id',   l.column_id,
            'resolves_cards', l.resolves_cards,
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
            'links',       c.links,
            'claim',       c.claim,
            'status_line', c.status_line,
            'needs_you',   c.needs_you,
            'questions',   c.questions,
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
            'connection_name', cc.connection_name,
            'edited_at',   cc.edited_at,
            'created_at',  cc.created_at)
            || case when cc.reply_to is null then '{}'::jsonb
                    else jsonb_build_object('quote', public.message_quote(cc.reply_to)) end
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
            'connection_name', bm.connection_name,
            'edited_at',    bm.edited_at,
            'created_at',   bm.created_at)
            || case when bm.reply_to is null then '{}'::jsonb
                    else jsonb_build_object('quote', public.message_quote(bm.reply_to)) end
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
