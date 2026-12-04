-- 0113: notifications are written by database functions only (card #223).
--
-- Every notifications row is inserted by a SECURITY DEFINER database
-- function with a fixed search_path. Each one derives the recipients,
-- the click target and the excerpt from the row that caused the note
-- (the comment, the board message, the card description, the card's
-- assignees, the access grant, the access ask), pins the actor to
-- auth.uid() and checks the caller's right on that source row. API
-- roles hold no INSERT on the table.
--
-- The ops redefined below keep their names, signatures and behaviour,
-- so the previously deployed app notifies as before on this schema.

-- ── the chat-mention resolver both chat writers share ─────────────────────
-- Resolve-only from its latest definition (0111): the loud/quiet
-- target sets and the withheld report, as descriptors — the writes
-- themselves moved to the definer functions below, so this cannot
-- insert a row any more. Only those writers call it (execute is
-- taken away from every API role), and the audience is resolved
-- through the recipient probe the 0111 policy used.
create or replace function public.notify_chat_mentions(
  p_actor_id uuid,
  p_board_id uuid,
  p_card_id uuid,
  p_body text,
  p_followers uuid[] DEFAULT '{}'::uuid[]
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_all     boolean;
  v_targets uuid[];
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
  -- workspace members who can see the board, minus the author. The loud
  -- and quiet target sets are resolved in ONE statement (a WITH is
  -- scoped to a single query).
  with
    mentioned as (
      select distinct ref from public.parse_mentions(p_body) pm where pm.kind = 'user'
    ),
    mentioned_teams as (
      select distinct ref from public.parse_mentions(p_body) pm where pm.kind = 'team'
    ),
    audience as (
      select wm.user_id as uid
      from public.workspace_members wm
      where wm.workspace_id = v_ws
        and wm.user_id is distinct from p_actor_id
        -- the recipient probe answers exactly the board-visibility rules
        and public.user_board_access_for(p_board_id, wm.user_id) is not null
    ),
    resolved as (
      select a.uid,
             exists (select 1 from mentioned m where m.ref = a.uid) as is_direct,
             exists (select 1 from public.team_members tm
                     join mentioned_teams mt on mt.ref = tm.team_id
                     where tm.user_id = a.uid) as is_team,
             -- The level (the app's chatLevelFor): the audience member's
             -- saved pref through chat_audience_level (0110) — a saved
             -- pref always wins; the default rides follower status.
             coalesce(public.chat_audience_level(p_board_id, p_card_id, a.uid),
                      case when a.uid = any (coalesce(p_followers, '{}'::uuid[]))
                           then 'all' else 'mentions_team' end) as level
      from audience a
    )
  select coalesce(array_agg(r.uid order by r.uid) filter (where r.level <> 'none'
                     and (r.is_direct or v_all or (r.is_team and r.level in ('mentions_team', 'all')))),
                  '{}'::uuid[]),
         coalesce(array_agg(r.uid order by r.uid) filter (where r.level = 'all'
                     and not (r.is_direct or v_all or r.is_team)),
                  '{}'::uuid[])
  into v_targets, v_quiet
  from resolved r;

  -- The withheld report: mentioned people who cannot see the board,
  -- and mentioned teams with no accessible member at all.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.ref, 'name',
             coalesce(nullif(pr.display_name, ''), split_part(pr.email, '@', 1), 'someone'))
           order by x.ref), '[]'::jsonb)
  into v_rows
  from (select distinct ref from public.parse_mentions(p_body) pm
        where pm.kind = 'user' and ref is distinct from p_actor_id) x
  left join public.profiles pr on pr.id = x.ref
    -- The name is resolved under the caller's own visibility (the
    -- profiles policies restated: their row, or a shared workspace):
    -- the definer engine no longer has the caller's RLS to lean on,
    -- and someone the caller cannot see must still read as 'someone'.
    and (
      x.ref = p_actor_id
      or exists (
        select 1 from public.workspace_members me
        join public.workspace_members them
          on them.workspace_id = me.workspace_id
        where me.user_id = p_actor_id and them.user_id = x.ref
      )
    )
  where not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws
      and wm.user_id = x.ref
      and (
        exists (select 1 from public.board_access ba
                where ba.board_id = p_board_id and ba.user_id = x.ref)
        or exists (select 1 from public.boards b
                   where b.id = p_board_id and b.owner_id = x.ref)
        or wm.role in ('owner', 'admin')
        or exists (select 1 from public.team_members tm
                   join public.board_team_access bta on bta.team_id = tm.team_id
                   where bta.board_id = p_board_id and tm.user_id = x.ref)
      ));

  return jsonb_build_object(
    'loud', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'subject_id', null, 'subject_team_id', null,
               'body', left(coalesce(p_body, ''), 200))
             order by t)
      from unnest(v_targets) as t), '[]'::jsonb),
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
            where pm.kind = 'team') x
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
        join public.workspace_members wm
          on wm.user_id = tm.user_id and wm.workspace_id = v_ws
        where tm.team_id = x.ref
          and (
            exists (select 1 from public.board_access ba
                    where ba.board_id = p_board_id and ba.user_id = tm.user_id)
            or exists (select 1 from public.boards b
                       where b.id = p_board_id and b.owner_id = tm.user_id)
            or wm.role in ('owner', 'admin')
            or exists (select 1 from public.board_team_access bta
                       join public.team_members tm2 on tm2.team_id = bta.team_id
                       where bta.board_id = p_board_id and tm2.user_id = tm.user_id)
          )
      )
    ), '[]'::jsonb));

end;
$$;
revoke execute on function public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[]) from public, anon, authenticated;
grant  execute on function public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[]) to service_role;

-- ── comments: the mention/chat rows a comment justifies ──────────────────
-- Everything comes from the comment row itself: the excerpt is its
-- body, the click target is its card, the followers are the card's
-- own, and the actor is the JWT subject. The guard is the comment
-- insert policy restated for a direct call: the author, on a board
-- they can see, on a row that is not deleted.
create or replace function public.notify_comment_mentions(p_comment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  select cm.card_id, c.board_id, cm.body
  into v_card_id, v_board_id, v_body
  from public.card_comments cm
  join public.cards c on c.id = cm.card_id
  where cm.id = p_comment_id
    and cm.user_id = auth.uid()
    and cm.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- The card's followers (creator + assignees) ride the level default.
  select coalesce(array_agg(f.uid), '{}'::uuid[]) into v_followers
  from (
    select c.created_by as uid from public.cards c where c.id = v_card_id
    union
    select a.user_id from public.card_assignees a where a.card_id = v_card_id
  ) f
  where f.uid is not null;

  v_res := public.notify_chat_mentions(auth.uid(), v_board_id, v_card_id, v_body, v_followers);

  -- The rows the comment justifies, from the resolver's own sets.
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select (r->>'user_id')::uuid, r->>'kind', v_card_id, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from jsonb_array_elements(coalesce(v_res->'loud', '[]'::jsonb)
                            || coalesce(v_res->'quiet', '[]'::jsonb)) as r;

  return jsonb_build_object(
    'loud', v_res->'loud',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$$;
revoke execute on function public.notify_comment_mentions(uuid) from public, anon;
grant  execute on function public.notify_comment_mentions(uuid) to authenticated, service_role;

-- ── board chat: the mention/chat rows a message justifies ──────────────────
-- Same derivation from the message row; the guard is the board chat
-- insert policy restated: the author, with edit access, on a row
-- that is not deleted.
create or replace function public.notify_board_message_mentions(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  from public.board_messages m
  where m.id = p_message_id
    and m.user_id = auth.uid()
    and m.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
  if public.user_board_access(v_board_id) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;

  v_res := public.notify_chat_mentions(auth.uid(), v_board_id, null, v_body, '{}'::uuid[]);

  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select (r->>'user_id')::uuid, r->>'kind', null, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from jsonb_array_elements(coalesce(v_res->'loud', '[]'::jsonb)
                            || coalesce(v_res->'quiet', '[]'::jsonb)) as r;

  return jsonb_build_object(
    'loud', v_res->'loud',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$$;
revoke execute on function public.notify_board_message_mentions(uuid) from public, anon;
grant  execute on function public.notify_board_message_mentions(uuid) to authenticated, service_role;

-- ── card descriptions: the mention rows a description justifies ───────────
-- The audience is the description's own mention targets; the excerpt
-- is the description itself. The guard is the card update policy
-- restated: only an editor of the card's board sends description
-- mentions.
drop function if exists public.notify_card_description_mentions(uuid, uuid, uuid, text);
create or replace function public.notify_card_description_mentions(p_card_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board_id uuid;
  v_body     text;
  v_all      boolean;
  v_targets  uuid[];
  v_rows     jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select c.board_id, c.description
  into v_board_id, v_body
  from public.cards c
  where c.id = p_card_id;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if public.user_board_access(v_board_id) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  v_all := v_body ~* '\]\(all:everyone\)';

  -- The audience (a pure read — WITH is safe on the read side): the
  -- description's mention targets who can see the board, minus the
  -- author, each at their own per-card level.
  with
    direct as (
      select distinct (m[1])::uuid as uid
      from regexp_matches(coalesce(v_body, ''),
                          '\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
    ),
    teamies as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(v_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.team_members tm on tm.team_id = (m[1])::uuid
    ),
    audience as (
      -- The audience is ONLY the mention targets (an @all alone
      -- addresses nobody here) — minus the author.
      select u.uid,
             exists (select 1 from direct d where d.uid = u.uid) as is_direct,
             exists (select 1 from teamies t where t.uid = u.uid) as is_team
      from (select uid from direct union select uid from teamies) u
      where u.uid is distinct from auth.uid()
    ),
    accessible as (
      -- A mention that lands on someone who cannot see the board must
      -- not notify (the app's filterInaccessible).
      select a.uid, a.is_direct, a.is_team,
             coalesce(public.chat_audience_level(v_board_id, p_card_id, a.uid),
                      'mentions_team') as level
      from audience a
      where public.user_board_access_for(v_board_id, a.uid) is not null
    )
  select coalesce(array_agg(c.uid order by c.uid), '{}'::uuid[])
  into v_targets
  from accessible c
  where c.level <> 'none'
    and (c.is_direct or v_all or (c.is_team and c.level in ('mentions_team', 'all')));

  if array_length(v_targets, 1) is null then
    return '[]'::jsonb;
  end if;

  -- The rows the description justifies.
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select t, 'mention', p_card_id, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from unnest(v_targets) as t;

  -- The inserted rows, as descriptors for the web push fan-out.
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
           'board_id', v_board_id, 'actor_id', auth.uid(), 'subject_id', null,
           'subject_team_id', null, 'body', left(coalesce(v_body, ''), 200))
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_targets) as t;
  return v_rows;
end;
$$;
revoke execute on function public.notify_card_description_mentions(uuid) from public, anon;
grant  execute on function public.notify_card_description_mentions(uuid) to authenticated, service_role;

-- ── assignments: the rows a card's assignees justify ───────────────────────
-- Recipients are the card's own assignee rows — the ones that are new
-- to this change (the caller states the previous set, which can only
-- shrink the outcome), minus the actor, each one still able to see
-- the board. The guard is the card update policy restated: an editor.
create or replace function public.notify_new_assignees(p_card_id uuid, p_prev uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_board_id uuid;
  v_added    uuid[];
  v_rows     jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select c.board_id into v_board_id from public.cards c where c.id = p_card_id;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if public.user_board_access(v_board_id) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select coalesce(array_agg(a.user_id order by a.user_id), '{}'::uuid[]) into v_added
  from public.card_assignees a
  where a.card_id = p_card_id
    and a.user_id is distinct from auth.uid()
    and not (a.user_id = any (coalesce(p_prev, '{}'::uuid[])))
    -- a note only reaches someone who can see the board
    and public.user_board_access_for(v_board_id, a.user_id) is not null;
  if array_length(v_added, 1) is null then
    return '[]'::jsonb;
  end if;

  insert into public.notifications (user_id, kind, card_id, board_id, actor_id)
  select t, 'assignment', p_card_id, v_board_id, auth.uid()
  from unnest(v_added) as t;

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'assignment', 'card_id', p_card_id,
           'board_id', v_board_id, 'actor_id', auth.uid(), 'subject_id', null,
           'subject_team_id', null, 'body', null)
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_added) as t;
  return v_rows;
end;
$$;
revoke execute on function public.notify_new_assignees(uuid, uuid[]) from public, anon;
grant  execute on function public.notify_new_assignees(uuid, uuid[]) to authenticated, service_role;

-- ── access asks: the rows a request justifies ──────────────────────────────
-- Recipients are the workspace's owners/admins except the asker,
-- derived from the membership rows — once per subject, minus a
-- pending request for the same (board, subject). The guard is the op
-- gate restated: anyone who can see the board may ask about it.
create or replace function public.notify_access_requests(
  p_board_id uuid,
  p_user_ids uuid[],
  p_team_ids uuid[],
  p_card_id uuid,
  p_body text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws    uuid;
  v_users uuid[];
  v_teams uuid[];
  v_rows  jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if p_board_id is null or public.user_board_access(p_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = p_board_id;
  -- The click target belongs to the board the request is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- Subjects that name a person or a team, nothing else — and only
  -- ones the caller can see (the profiles/teams policies restated).
  -- The op validated the same rules under the caller's own RLS; the
  -- writer states them for a direct call.
  select coalesce(array_agg(u order by u), '{}'::uuid[]) into v_users
  from unnest(coalesce(p_user_ids, '{}'::uuid[])) as u
  where exists (select 1 from public.profiles pr where pr.id = u)
    and (
      u = auth.uid()
      or exists (
        select 1 from public.workspace_members me
        join public.workspace_members them
          on them.workspace_id = me.workspace_id
        where me.user_id = auth.uid() and them.user_id = u
      )
    );
  select coalesce(array_agg(t order by t), '{}'::uuid[]) into v_teams
  from unnest(coalesce(p_team_ids, '{}'::uuid[])) as t
  where exists (select 1 from public.teams te where te.id = t)
    and exists (
      select 1 from public.workspace_members me
      where me.user_id = auth.uid()
        and me.workspace_id = (select te2.workspace_id
                                from public.teams te2 where te2.id = t)
    );

  -- The rows the ask justifies, resolved once and inserted from the
  -- same set (never a re-query).
  select coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', wm.user_id, 'kind', 'access_request', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', s.uid, 'subject_team_id', null, 'body', left(p_body, 200))
           order by wm.user_id, s.uid)
    from public.workspace_members wm
    cross join unnest(v_users) as s(uid)
    where wm.workspace_id = v_ws
      and wm.role in ('owner', 'admin')
      and wm.user_id <> auth.uid()
      and not public.access_request_pending(p_board_id, s.uid, null)
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', wm.user_id, 'kind', 'access_request', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', s.tid, 'body', left(p_body, 200))
           order by wm.user_id, s.tid)
    from public.workspace_members wm
    cross join unnest(v_teams) as s(tid)
    where wm.workspace_id = v_ws
      and wm.role in ('owner', 'admin')
      and wm.user_id <> auth.uid()
      and not public.access_request_pending(p_board_id, null, s.tid)
  ), '[]'::jsonb)
  into v_rows;

  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body)
  select (r->>'user_id')::uuid, 'access_request', p_card_id, p_board_id, auth.uid(),
         (r->>'subject_id')::uuid, (r->>'subject_team_id')::uuid, left(p_body, 200)
  from jsonb_array_elements(v_rows) as r;
  return v_rows;
end;
$$;
revoke execute on function public.notify_access_requests(uuid, uuid[], uuid[], uuid, text) from public, anon;
grant  execute on function public.notify_access_requests(uuid, uuid[], uuid[], uuid, text) to authenticated, service_role;

-- ── access grants: the rows a grant justifies ──────────────────────────────
-- Recipients are the people the grant rows themselves name: the
-- requested users who hold a board_access row on the board now, and
-- the members of the requested teams with a board_team_access row.
-- The withheld mention, the access note and the granter's own
-- confirmation all derive from those rows. The guard is the
-- board_access insert policy restated: the delegation right.
create or replace function public.notify_access_grants(
  p_board_id uuid,
  p_user_ids uuid[],
  p_team_ids uuid[],
  p_card_id uuid,
  p_body text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_users uuid[];
  v_teams uuid[];
  v_rows  jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if p_board_id is null or public.user_board_access(p_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- The delegation right board_access' policies carry: a workspace
  -- owner/admin, an editor on a delegation-enabled board, or a team
  -- admin on the board.
  if not (
    public.user_is_workspace_admin_of_board(p_board_id)
    or (coalesce((select b.access_delegation from public.boards b where b.id = p_board_id), false)
        and public.user_board_access(p_board_id) = 'edit')
    or public.user_is_team_admin_on_board(p_board_id)
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board', jsonb_build_object('entity', 'board'));
  end if;
  -- The click target belongs to the board the grant is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- Who actually holds a grant row on the board now (the op just
  -- wrote them; a subject whose insert was refused is not here).
  select coalesce(array_agg(u order by u), '{}'::uuid[]) into v_users
  from unnest(coalesce(p_user_ids, '{}'::uuid[])) as u
  where exists (select 1 from public.board_access ba
                where ba.board_id = p_board_id and ba.user_id = u)
    and public.user_board_access_for(p_board_id, u) is not null;
  select coalesce(array_agg(t order by t), '{}'::uuid[]) into v_teams
  from unnest(coalesce(p_team_ids, '{}'::uuid[])) as t
  where exists (select 1 from public.board_team_access bta
                where bta.board_id = p_board_id and bta.team_id = t);

  -- The rows the grant justifies: per user the withheld mention + the
  -- access note + the granter's confirmation; per team the same for
  -- each member, the note carrying the team.
  select coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', u, 'kind', 'mention', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', null, 'body', left(p_body, 200))
           order by u)
    from unnest(v_users) as u
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', u, 'kind', 'access_granted', 'card_id', null,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', null, 'body', null)
           order by u)
    from unnest(v_users) as u
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', auth.uid(), 'kind', 'access_provided', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', u, 'subject_team_id', null, 'body', null)
           order by u)
    from unnest(v_users) as u
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', tm.user_id, 'kind', 'mention', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', t, 'body', left(p_body, 200))
           order by t, tm.user_id)
    from unnest(v_teams) as t
    join public.team_members tm on tm.team_id = t
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', tm.user_id, 'kind', 'access_granted', 'card_id', null,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', t, 'body', null)
           order by t, tm.user_id)
    from unnest(v_teams) as t
    join public.team_members tm on tm.team_id = t
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', auth.uid(), 'kind', 'access_provided', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', t, 'body', null)
           order by t)
    from unnest(v_teams) as t
  ), '[]'::jsonb)
  into v_rows;

  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body)
  select (r->>'user_id')::uuid, r->>'kind',
         case when r->>'kind' = 'mention' then p_card_id
              when r->>'kind' = 'access_provided' then p_card_id
              else null end,
         p_board_id, auth.uid(),
         (r->>'subject_id')::uuid, (r->>'subject_team_id')::uuid,
         -- the excerpt rides only the withheld mention it re-delivers
         case when r->>'kind' = 'mention' then left(p_body, 200) end
  from jsonb_array_elements(v_rows) as r;
  return jsonb_build_object(
    'rows', v_rows,
    'granted_users', coalesce(array_length(v_users, 1), 0),
    'granted_teams', coalesce(array_length(v_teams, 1), 0));
end;
$$;
revoke execute on function public.notify_access_grants(uuid, uuid[], uuid[], uuid, text) from public, anon;
grant  execute on function public.notify_access_grants(uuid, uuid[], uuid[], uuid, text) to authenticated, service_role;

-- ── mcp_add_comment: latest definition 0104_chat_comment_write_path.sql ────
-- + the mention/chat rows ride the comment's own definer writer (the
--   resolve-only engine no longer inserts).
create or replace function public.mcp_add_comment(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_card_id  uuid;
  v_board_id uuid;
  v_ws       uuid;
  v_new_id   uuid;
  v_created  timestamptz;
  v_author   text;
  v_avatar   text;
  v_push     jsonb := '[]'::jsonb;
  v_mention  jsonb;
  v_withheld jsonb;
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
  -- Server-assigned send order: parallel posters serialize on the
  -- per-card chat_seq counter, and the allocation rides this call's
  -- transaction (a failed insert rolls the sequence back with it).
  insert into public.card_comments (card_id, user_id, body, seq, client_op)
  values (v_card_id, p_user_id, left(p_arg->>'body', 4000),
          public.allocate_chat_seq('card_comment', v_card_id),
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  returning id, created_at into v_new_id, v_created;
  -- The trail row the web writer logged (entity = the comment itself).
  perform public.log_event(p_user_id, 'comment.created', 'comment', v_new_id, v_board_id, null,
          jsonb_build_object('card_id', v_card_id));
  -- Notifications by each person's CARD level: mentions stay loud; the
  -- card's followers (creator + assignees) default to 'all' — quiet
  -- chat rows. Derived from the comment row this op just wrote, by
  -- its definer writer. Best effort: a notification failure never
  -- loses the comment (L4 rule 5).
  begin
    v_mention := public.notify_comment_mentions(v_new_id);
    v_push := v_push || coalesce(v_mention->'loud', '[]'::jsonb);
  exception when others then
    raise warning 'add_comment mention notifications failed: %', sqlerrm;
    v_mention := jsonb_build_object('loud', '[]'::jsonb,
                                    'withheld_users', '[]'::jsonb,
                                    'withheld_teams', '[]'::jsonb);
  end;
  v_withheld := jsonb_build_object(
    'users', coalesce(v_mention->'withheld_users', '[]'::jsonb),
    'teams', coalesce(v_mention->'withheld_teams', '[]'::jsonb));
  -- Mention backlinks: cards cited in the comment get a 'mentioned' row
  -- in their own trail; boards cited get a message in their own chat.
  -- Best effort in the app — failures never broke the comment.
  begin
    perform public.log_card_mentions(p_arg->>'body', 'comment', v_board_id, v_card_id, v_new_id);
    perform public.log_board_mentions(p_arg->>'body', 'comment', v_board_id, v_card_id, v_new_id);
  exception when others then
    raise warning 'add_comment backlinks failed: %', sqlerrm;
  end;
  -- The minted row (the web relay's instant add): author identity rides
  -- the result, so the wrapper stays one RPC.
  select coalesce(nullif(pr.display_name, ''), 'Someone'),
         coalesce(pr.avatar_url, '')
  into v_author, v_avatar
  from public.card_comments cm
  left join public.profiles pr on pr.id = cm.user_id
  where cm.id = v_new_id;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'comment_id', v_new_id,
      'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                    'author_id', p_user_id, 'author_name', v_author,
                                    'avatar_url', nullif(v_avatar, '')),
      'delivered_mentions', coalesce((
        select jsonb_agg(distinct t->>'user_id' order by (t->>'user_id'))
        from jsonb_array_elements(coalesce(v_mention->'loud', '[]'::jsonb)) t), '[]'::jsonb),
      'withheld_mentions', v_withheld),
    -- The loud rows the comment's writer just inserted (web push
    -- fan-out; the edge function only serialises "data", so agents
    -- never see this).
    'notifications', v_push);

end;
$$;

-- ── mcp_post_board_message: latest definition 0104_chat_comment_write_path.sql
-- + the mention/chat rows ride the message's own definer writer.
create or replace function public.mcp_post_board_message(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_ws       uuid;
  v_new_id   uuid;
  v_created  timestamptz;
  v_author   text;
  v_avatar   text;
  v_push     jsonb := '[]'::jsonb;
  v_mention  jsonb;
  v_withheld jsonb;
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
  -- Board chat needs edit access (card comments are open to viewers).
  if public.user_board_access(v_board_id) = 'view' then
    perform public.orb_raise('READ_ONLY', 'Board chat: read-only — you only have VIEW access to this board. Card comments still work; posting to the board chat does not.', jsonb_build_object('entity', 'board'));
  end if;
  -- Server-assigned send order, riding this call's transaction.
  insert into public.board_messages (board_id, user_id, body, seq, client_op)
  values (v_board_id, p_user_id, left(p_arg->>'body', 4000),
          public.allocate_chat_seq('board_message', v_board_id),
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  returning id, created_at into v_new_id, v_created;
  -- The trail row the web writer logged (entity = the message itself).
  perform public.log_event(p_user_id, 'chat.message', 'message', v_new_id, v_board_id, null,
          '{}'::jsonb);
  -- Notifications by each person's board-chat level: mentions stay
  -- loud, 'all' subscribers get quiet chat rows. Derived from the
  -- message row this op just wrote, by its definer writer. Best
  -- effort.
  begin
    v_mention := public.notify_board_message_mentions(v_new_id);
    v_push := v_push || coalesce(v_mention->'loud', '[]'::jsonb);
  exception when others then
    raise warning 'post_board_message mention notifications failed: %', sqlerrm;
    v_mention := jsonb_build_object('loud', '[]'::jsonb,
                                    'withheld_users', '[]'::jsonb,
                                    'withheld_teams', '[]'::jsonb);
  end;
  v_withheld := jsonb_build_object(
    'users', coalesce(v_mention->'withheld_users', '[]'::jsonb),
    'teams', coalesce(v_mention->'withheld_teams', '[]'::jsonb));
  -- Mention backlinks: cards cited in the message get a row in their
  -- own trail; boards cited get a message in their own chat. Best
  -- effort — never blocks the message.
  begin
    perform public.log_card_mentions(p_arg->>'body', 'chat', v_board_id, null, v_new_id);
    perform public.log_board_mentions(p_arg->>'body', 'chat', v_board_id, null, v_new_id);
  exception when others then
    raise warning 'post_board_message backlinks failed: %', sqlerrm;
  end;
  -- The minted row (the web relay's instant add).
  select coalesce(nullif(pr.display_name, ''), 'Someone'),
         coalesce(pr.avatar_url, '')
  into v_author, v_avatar
  from public.board_messages m
  left join public.profiles pr on pr.id = m.user_id
  where m.id = v_new_id;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'message_id', v_new_id,
      'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                    'author_id', p_user_id, 'author_name', v_author,
                                    'avatar_url', nullif(v_avatar, '')),
      'delivered_mentions', coalesce((
        select jsonb_agg(distinct t->>'user_id' order by (t->>'user_id'))
        from jsonb_array_elements(coalesce(v_mention->'loud', '[]'::jsonb)) t), '[]'::jsonb),
      'withheld_mentions', v_withheld),
    'notifications', v_push);

end;
$$;

-- ── mcp_update_card: latest definition 0111_scope_notification_writes.sql ─
-- + the description mentions ride the card's own definer writer, and
--   the assignment rows ride the assignees' writer.
create or replace function public.mcp_update_card(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_card_id  uuid;
  v_board_id uuid;
  v_title    text;
  v_prio     text;
  v_desc     text;
  v_prev     uuid[];
  v_push     jsonb := '[]'::jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- The web's provisional echo (0012): a card opened mid-provisional can
  -- still carry its temp id — the durable row (same client_op) is
  -- already in the database. RLS gates the fallback to visible cards.
  if not exists (select 1 from public.cards c where c.id = v_card_id)
     and p_arg ? 'client_op' then
    select c.id into v_card_id
    from public.cards c
    where c.client_op = (p_arg->>'client_op')::uuid
    limit 1;
  end if;
  -- Capture the BEFORE state: timeline diffs read "from -> to"
  -- (same events the web app logged).
  select c.board_id, c.title, coalesce(c.priority, ''), c.description
  into v_board_id, v_title, v_prio, v_desc
  from public.cards c where c.id = v_card_id;
  if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_card', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;

  if p_arg ? 'title' then
    update public.cards set title = left(p_arg->>'title', 200) where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    if left(p_arg->>'title', 200) is distinct from v_title then
      perform public.log_event(p_user_id, 'renamed', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', v_title, 'to', left(p_arg->>'title', 200)));
    end if;
  end if;
  if p_arg ? 'description' then
    update public.cards set description = left(coalesce(p_arg->>'description', ''), 8000) where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    -- The trail renders the diff only for string snapshots (0063), and a
    -- null -> '' edit IS a change (the app compared against null too).
    if v_desc is distinct from left(coalesce(p_arg->>'description', ''), 8000) then
      perform public.log_event(p_user_id, 'description', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', coalesce(v_desc, ''), 'to', left(coalesce(p_arg->>'description', ''), 8000)));
      -- Mention backlinks: cards cited in the new description get a
      -- 'mentioned' row in their own trail (the host card is the
      -- dedupe anchor). Best effort in the app — failures never broke
      -- the write, so they must not here either (L4 rule 5).
      begin
        perform public.log_card_mentions(left(coalesce(p_arg->>'description', ''), 8000), 'description', v_board_id, v_card_id, v_card_id);
        perform public.log_board_mentions(left(coalesce(p_arg->>'description', ''), 8000), 'description', v_board_id, v_card_id, v_card_id);
      exception when others then
        raise warning 'update_card description backlinks failed: %', sqlerrm;
      end;
    end if;
    -- Description mentions: everyone @referenced in the description.
    -- The app notified on EVERY description-carrying update — changed
    -- or not (the drawer re-saves the field) — so the guard matches.
    -- Derived from the card row this op just wrote, by its definer
    -- writer. Best effort too.
    begin
      v_push := v_push || public.notify_card_description_mentions(v_card_id);
    exception when others then
      raise warning 'update_card mention notifications failed: %', sqlerrm;
    end;
  end if;
  if p_arg ? 'priority' then
    if nullif(p_arg->>'priority', '') is not null
       and p_arg->>'priority' not in ('low', 'medium', 'high', 'urgent') then
      perform public.orb_raise('VALIDATION', 'priority must be one of low, medium, high, urgent (or empty)');
    end if;
    update public.cards set priority = nullif(p_arg->>'priority', '') where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    if coalesce(p_arg->>'priority', '') is distinct from v_prio then
      perform public.log_event(p_user_id, 'priority', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', nullif(v_prio, ''), 'to', nullif(p_arg->>'priority', '')));
    end if;
  end if;
  -- Tags: replace the linked set (the tags themselves are shared rows).
  -- One transaction: a failure anywhere rolls the delete back, so the
  -- card never loses the tags it had (the bug this card fixes).
  if p_arg ? 'tag_ids' then
    select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
    if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
    select coalesce(array_agg(ct.tag_id order by ct.tag_id), '{}'::uuid[]) into v_prev
    from public.card_tags ct where ct.card_id = v_card_id;
    delete from public.card_tags where card_id = v_card_id;
    insert into public.card_tags (card_id, tag_id)
    select distinct v_card_id, x::uuid
    from jsonb_array_elements_text(p_arg->'tag_ids') as x
    where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      -- Tags are workspace vocabulary: only this card's workspace's
      -- tags may be attached (round-3: cross-workspace injection).
      and exists (
        select 1 from public.tags t
        where t.id = x::uuid
          and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id)
      );
    -- Timeline: tags added / removed — ids + name snapshots. This
    -- event was missing from MCP entirely (0058); the web app logs
    -- the same shape.
    if exists (
         select 1 from public.card_tags ct
         where ct.card_id = v_card_id and not (ct.tag_id = any (v_prev))
       )
        or exists (
         select 1
         from unnest(v_prev) as x
         where not exists (
           select 1 from public.card_tags ct
           where ct.card_id = v_card_id and ct.tag_id = x
         )
       ) then
      perform public.log_event(p_user_id, 'tags', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
        'added', coalesce((
          select jsonb_agg(jsonb_build_object('id', ct.tag_id, 'name', t.name) order by ct.tag_id)
          from public.card_tags ct
          join public.tags t on t.id = ct.tag_id
          where ct.card_id = v_card_id and not (ct.tag_id = any (v_prev))
        ), '[]'::jsonb),
        'removed', coalesce((
          select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.id)
          from public.tags t
          where t.id = any (v_prev)
            and not exists (
              select 1 from public.card_tags ct
              where ct.card_id = v_card_id and ct.tag_id = t.id
            )
        ), '[]'::jsonb)
      ));
    end if;
  end if;
  -- Assignees: replace-set semantics, exactly like the app's updateCard.
  if p_arg ? 'assignees' then
    select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
    if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
    -- Remember who is assigned now, so only NEWLY added people notify.
    select coalesce(array_agg(a.user_id order by a.user_id), '{}'::uuid[]) into v_prev
    from public.card_assignees a where a.card_id = v_card_id;
    delete from public.card_assignees where card_id = v_card_id;
    insert into public.card_assignees (card_id, user_id)
    select distinct v_card_id, x::uuid
    from jsonb_array_elements_text(p_arg->'assignees') as x
    where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    -- The app notifies people newly assigned (never the actor
    -- themselves) and web-pushes each row; the push fan-out is the web
    -- wrapper's job, so the inserted rows ride the result. Derived from
    -- the card's assignee rows by their definer writer. Best effort: a
    -- notification failure never broke the app's write.
    begin
      v_push := v_push || public.notify_new_assignees(v_card_id, v_prev);
    exception when others then
      raise warning 'update_card assignment notifications failed: %', sqlerrm;
    end;
    -- Timeline: who got assigned / unassigned — ids + name snapshots
    -- (0058: chips resolve the CURRENT name by id; the snapshot is
    -- the fallback when the person is gone — the app's own fallback
    -- chain: display name, email local part, 'someone'). Only logged
    -- when the replace actually changed the set (same noise filter as
    -- the web writer).
    if exists (
         select 1 from public.card_assignees a
         where a.card_id = v_card_id and not (a.user_id = any (v_prev))
       )
        or exists (
         select 1
         from unnest(v_prev) as x
         where not exists (
           select 1 from public.card_assignees a
           where a.card_id = v_card_id and a.user_id = x
         )
       ) then
      perform public.log_event(p_user_id, 'assignees', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
        'added', coalesce((
          select jsonb_agg(jsonb_build_object('id', a.user_id, 'name', coalesce(pr.display_name, split_part(pr.email, '@', 1), 'someone')) order by a.user_id)
          from public.card_assignees a
          left join public.profiles pr on pr.id = a.user_id
          where a.card_id = v_card_id and not (a.user_id = any (v_prev))
        ), '[]'::jsonb),
        'removed', coalesce((
          select jsonb_agg(jsonb_build_object('id', pr.id, 'name', coalesce(pr.display_name, split_part(pr.email, '@', 1), 'someone')) order by pr.id)
          from public.profiles pr
          where pr.id = any (v_prev)
            and not exists (
              select 1 from public.card_assignees a
              where a.card_id = v_card_id and a.user_id = pr.id
            )
        ), '[]'::jsonb)
      ));
    end if;
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('card_id', v_card_id) || coalesce((select jsonb_build_object('title', c.title, 'priority', c.priority, 'description', c.description) from public.cards c where c.id = v_card_id), '{}'::jsonb),
    -- The loud rows this op's writers just inserted (web push fan-out;
    -- the edge function only serialises "data", so agents never see
    -- this).
    'notifications', v_push);

end;
$$;

-- ── mcp_request_board_access: latest definition 0103_board_write_path.sql ──
-- + the request rows ride the ask's own definer writer.
create or replace function public.mcp_request_board_access(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_ws uuid;
  v_body text;
  v_users uuid[];
  v_teams uuid[];
  v_push jsonb := '[]'::jsonb;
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
       or not public.mcp_op_ok(p_ws_ops, 'request_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if v_ws is null then perform public.orb_raise('NOT_FOUND', 'board not found', jsonb_build_object('entity', 'board')); end if;
  v_body := case when p_arg ? 'body' then left(p_arg->>'body', 200) end;
  -- Valid subjects only (strict uuids that exist as profiles/teams).
  create temp table if not exists mcp_req_subjects (kind text, subject uuid, primary key (kind, subject)) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  delete from mcp_req_subjects where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_req_subjects
  select 'user', x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.profiles pr where pr.id = x::uuid);
  insert into mcp_req_subjects
  select 'team', x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.teams t where t.id = x::uuid);
  if (select count(*) from mcp_req_subjects)
     < jsonb_array_length(coalesce(p_arg->'user_ids', '[]'::jsonb))
       + jsonb_array_length(coalesce(p_arg->'team_ids', '[]'::jsonb)) then
    perform public.orb_raise('NOT_FOUND', 'unknown user or team in the request', jsonb_build_object('entity', 'team'));
  end if;
  -- Ask every workspace owner/admin except the caller, per subject —
  -- but only when a PENDING request for the same (board, subject)
  -- doesn't already exist (repeat calls must not spam). The rows are
  -- derived from the membership rows by the ask's definer writer.
  select coalesce(array_agg(subject), '{}'::uuid[]) into v_users
  from mcp_req_subjects where kind = 'user';
  select coalesce(array_agg(subject), '{}'::uuid[]) into v_teams
  from mcp_req_subjects where kind = 'team';
  v_push := public.notify_access_requests(v_board_id, v_users, v_teams,
                                          nullif(p_arg->>'card_id', '')::uuid, v_body);
  -- 'asked' is what THIS call actually sent, not the admin count.
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('asked', jsonb_array_length(v_push)), 'notifications', v_push);

end;
$$;

-- ── mcp_grant_board_access: latest definition 0103_board_write_path.sql ────
-- + the granted rows ride the grant's own definer writer (derived from
--   the access rows that actually landed).
create or replace function public.mcp_grant_board_access(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_body text;
  v_users uuid[];
  v_teams uuid[];
  v_granted jsonb;
  v_push jsonb := '[]'::jsonb;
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
       or not public.mcp_op_ok(p_ws_ops, 'grant_board_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The gate mirrors the board_access INSERT policy exactly (the app
  -- relies on it).
  if not (
    public.user_is_workspace_admin_of_board(v_board_id)
    or (coalesce((select b.access_delegation from public.boards b where b.id = v_board_id), false)
        and public.user_board_access(v_board_id) = 'edit')
    or public.user_is_team_admin_on_board(v_board_id)
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board (needs the board''s access delegation setting with edit access, or a workspace owner/admin)', jsonb_build_object('entity', 'workspace'));
  end if;
  -- The app's body contract: null when it passes none (the withheld
  -- mention re-delivery carries the comment text only when there is one).
  v_body := case when p_arg ? 'body' then left(p_arg->>'body', 200) end;
  -- Valid subjects only: strict uuids that exist. A bogus id must
  -- never kill the op with a raw FK error.
  create temp table if not exists mcp_grant_users (user_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  create temp table if not exists mcp_grant_teams (team_id uuid primary key) on commit preserve rows;
  -- (session-scoped temp tables: recreate-per-call would break plpgsql plan caches)
  delete from mcp_grant_users where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_grant_users
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.profiles pr where pr.id = x::uuid);
  delete from mcp_grant_teams where true;  -- pg-safeupdate needs a WHERE (0090)
  insert into mcp_grant_teams
  select distinct x::uuid
  from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
  where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (select 1 from public.teams t where t.id = x::uuid);
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams)
     < jsonb_array_length(coalesce(p_arg->'user_ids', '[]'::jsonb))
       + jsonb_array_length(coalesce(p_arg->'team_ids', '[]'::jsonb)) then
    perform public.orb_raise('NOT_FOUND', 'unknown user or team in the request', jsonb_build_object('entity', 'team'));
  end if;
  -- The grants themselves (RLS-checked).
  insert into public.board_access (board_id, user_id, access)
  select v_board_id, u.user_id, 'edit' from mcp_grant_users u
  on conflict (board_id, user_id) do nothing;
  insert into public.board_team_access (board_id, team_id, access)
  select v_board_id, t.team_id, 'edit' from mcp_grant_teams t
  on conflict (board_id, team_id) do nothing;
  -- Notify ONLY what actually landed (an RLS-dropped insert must not
  -- produce fake 'granted' notifications): the writer derives its
  -- recipients from the access rows that exist now.
  select coalesce(array_agg(user_id), '{}'::uuid[]) into v_users from mcp_grant_users;
  select coalesce(array_agg(team_id), '{}'::uuid[]) into v_teams from mcp_grant_teams;
  v_granted := public.notify_access_grants(v_board_id, v_users, v_teams,
                                           nullif(p_arg->>'card_id', '')::uuid, v_body);
  if (select count(*) from mcp_grant_users) + (select count(*) from mcp_grant_teams) > 0
     and coalesce((v_granted->>'granted_users')::int, 0)
       + coalesce((v_granted->>'granted_teams')::int, 0) = 0 then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board', jsonb_build_object('entity', 'board'));
  end if;
  v_push := coalesce(v_granted->'rows', '[]'::jsonb);
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('board_id', v_board_id,
                              'granted_users', coalesce((v_granted->>'granted_users')::int, 0),
                              'granted_teams', coalesce((v_granted->>'granted_teams')::int, 0)),
    -- The rows the grant's writer just inserted (web push fan-out; the
    -- edge function only serialises "data", so agents never see this).
    'notifications', v_push);

end;
$$;

-- ── the contract: only database functions write ───────────────────────────
-- API roles hold no INSERT, so no insert policy is needed. The SECURITY
-- DEFINER writers above run as the table owner, which keeps its INSERT
-- right.
revoke insert on public.notifications from authenticated, anon;
drop policy if exists notifications_insert_scoped on public.notifications;
drop policy if exists notifications_insert_actor on public.notifications;
