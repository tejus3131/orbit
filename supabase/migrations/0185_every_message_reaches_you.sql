-- 0185: messages tell people (ADR-0054, ADR-0057).
-- A message in a direct message, or in a channel somebody asks every message
-- of, was pushed at best: no line in the list, no sound, no notice in the app.
-- Now it is a notification like any other, of the kind 'message'. Naming
-- somebody in an open channel reaches them before they have joined it. And
-- what is said on a card you follow is pushed like the rest.

alter table public.events drop constraint events_notice_kind;
alter table public.events add constraint events_notice_kind check (audience = 'board' or kind in (
  'mention', 'reply', 'assignment', 'comment', 'chat', 'message', 'invite', 'access_request',
  'access_provided', 'access_denied', 'access_granted', 'access_revoked', 'role_changed',
  'team_added', 'team_removed', 'workspace_purged', 'member_joined', 'member_left',
  'waiting', 'finished')) not valid;
alter table public.events validate constraint events_notice_kind;

-- ── who hears of a message ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.tell_of_message(p_message_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_msg     public.messages%rowtype;
  v_channel public.channels%rowtype;
  v_me      uuid := auth.uid();
  v_href    text;
  v_all     boolean;
  v_loud    jsonb := '[]'::jsonb;
  v_event   bigint;
  g         record;
  v_old     bigint[];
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
      union all
      -- Named in an open channel they have not joined: they may read it, so
      -- they hear of it. Everybody ("@All") stays everybody in it.
      select n.uid, 'mentions_team', bool_or(n.direct), true, false
      from named n
      where v_channel.kind = 'channel' and not v_channel.private and n.uid <> v_me
        and public.channel_access_of(v_channel.id, n.uid) is not null
        and not exists (select 1 from public.channel_access a
                          join public.teams t on t.id = a.team_id and t.account_id = n.uid
                         where a.channel_id = v_channel.id)
      group by n.uid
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
    -- A talk is one line in the list: the newest message takes the place of
    -- the last one. Messages that name somebody each keep their own.
    if g.kind = 'message' then
      with gone as (
        delete from public.notifications n using public.events e
         where e.id = n.event_id and e.channel_id = v_channel.id and e.kind = 'message'
           and n.account_id = any (g.uids)
        returning n.event_id)
      select array_agg(distinct event_id) into v_old from gone;
      delete from public.events e where e.id = any (v_old)
         and not exists (select 1 from public.notifications n where n.event_id = e.id);
    end if;
    insert into public.events (workspace_id, channel_id, actor_id, kind, entity_type, entity_id, detail, audience)
    values (v_channel.workspace_id, v_channel.id, v_msg.author, g.kind, 'channel', v_channel.id,
            jsonb_build_object('body', left(v_msg.body, 200), 'href', v_href), 'inbox')
    returning id into v_event;
    insert into public.notifications (account_id, event_id) select u, v_event from unnest(g.uids) u;
    v_loud := v_loud || (select jsonb_agg(jsonb_build_object(
      'user_id', u, 'kind', g.kind, 'card_id', null, 'board_id', null, 'actor_id', v_me,
      'subject_id', null, 'subject_team_id', null, 'href', v_href,
      'where', coalesce(v_channel.name, ''), 'body', left(v_msg.body, 200))) from unnest(g.uids) u);
  end loop;
  return jsonb_build_object('loud', v_loud, 'withheld_teams', '[]'::jsonb,
    -- Named, but it cannot reach them.
    'withheld_users', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.account_id, 'name', t.name) order by t.name)
      from (select distinct pm.ref from public.parse_mentions(v_msg.body) pm where pm.kind = 'team') m
      join public.teams t on t.id = m.ref and t.kind = 'person' and t.workspace_id = v_channel.workspace_id
      where not exists (select 1 from public.channel_access a
                         where a.channel_id = v_channel.id and a.team_id = t.id)
        and (v_channel.kind = 'dm' or v_channel.private)), '[]'::jsonb));
end;
$function$;

-- Somebody named you: a message that only tells you of itself does not count.
CREATE OR REPLACE FUNCTION public.my_conversations()
 RETURNS TABLE(id uuid, workspace_id uuid, kind text, name text, topic text, private boolean, archived boolean, joined boolean, access text, manages boolean, level text, unread integer, named boolean, last_seq bigint, last_read_seq bigint, last_at timestamp with time zone, people jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                  where e.channel_id = c.id and n.account_id = me.account_id and n.seen_at is null
                    and e.kind <> 'message'),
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
$function$;

-- ── every notice opens its own message ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.notify_chat_mentions(p_actor_id uuid, p_board_id uuid, p_card_id uuid, p_body text, p_followers uuid[] DEFAULT '{}'::uuid[], p_quoted uuid DEFAULT NULL::uuid, p_href text DEFAULT NULL::text)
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
               -- It opens the message itself.
               'href', p_href,
               'body', left(coalesce(p_body, ''), 200))
             order by x.t)
      from (select t, 'mention' as kind from unnest(v_targets) as t
            union all
            select t, 'reply' from unnest(v_replied) as t) x), '[]'::jsonb),
    'quiet', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t, 'kind', 'chat', 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'subject_id', null, 'subject_team_id', null, 'href', p_href,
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

-- ── the quiet rows are pushed too ────────────────────────────────────────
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
    'quiet', v_res->'quiet',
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
    'quiet', v_res->'quiet',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$function$;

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
    -- Everything just filed, for web push.
    'notifications', coalesce(v_mention->'loud', '[]'::jsonb) || coalesce(v_mention->'quiet', '[]'::jsonb));
end;
$function$;

-- An agent's notice says where it was said.
CREATE OR REPLACE FUNCTION public.take_agent_pushes()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$
  with taken as (
    delete from public.agent_pushes p
     where p.notification_id in (
       select notification_id from public.agent_pushes for update skip locked limit 100)
    returning p.notification_id, p.created_at)
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', n.account_id, 'kind', e.kind, 'card_id', e.card_id, 'board_id', e.board_id,
      'actor_id', actor.account_id, 'subject_id', about.account_id,
      'subject_team_id', case when about.kind <> 'person' then about.id end,
      'href', e.detail->>'href', 'body', e.detail->>'body')
      -- Only a talk has a place of its own; a direct message has no name.
      || case when e.channel_id is null then '{}'::jsonb else jsonb_build_object('where', coalesce(c.name, '')) end), '[]'::jsonb)
    from taken t
    join public.notifications n on n.id = t.notification_id and n.seen_at is null
    join public.events e on e.id = n.event_id
    left join public.channels c on c.id = e.channel_id
    left join public.teams actor on actor.id = e.actor_id
    left join public.teams about on about.id = e.subject
   where t.created_at > now() - interval '10 minutes'
$function$;

-- ── a notice says what the message says ─────────────────────────────────
-- A message taken back leaves no copy of itself in anybody's list, and a
-- changed one reads as it does now.
create function public.notice_follows_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.deleted_at is not null then
    delete from public.events e
     where e.channel_id = new.channel_id and e.audience = 'inbox'
       and split_part(e.detail->>'href', '?chat=', 2) = new.id::text;
  else
    update public.events e set detail = e.detail || jsonb_build_object('body', left(new.body, 200))
     where e.channel_id = new.channel_id and e.audience = 'inbox'
       and split_part(e.detail->>'href', '?chat=', 2) = new.id::text;
  end if;
  return null;
end $$;
revoke all on function public.notice_follows_message() from public, anon, authenticated;
create trigger notice_follows_message after update of body, deleted_at on public.messages
  for each row when (new.board_id is null
    and (new.body is distinct from old.body or (new.deleted_at is not null and old.deleted_at is null)))
  execute function public.notice_follows_message();
