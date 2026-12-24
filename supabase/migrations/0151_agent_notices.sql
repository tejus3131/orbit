-- What your agent does tells you, as if someone else had done it.
--
-- An agent acts as the person who connected it, and every notification
-- writer leaves out the person acting. So an agent could mention its own
-- person, answer on their card or hand them work, and they heard nothing.
-- One rule now decides who is left out (untold_actor), and a personal
-- setting, on unless turned off, brings the old silence back.
--
-- Which changes notify, how loudly, and each chat's own level are
-- unchanged: your agent is treated exactly like a teammate.

alter table public.status_settings
  add column agent_notices boolean not null default true;

-- The account a notice skips: whoever is acting, or nobody when their agent
-- is acting and they want to hear about it. `orbit.agent` is set by the MCP
-- dispatcher for its own transaction (0085), never by a client.
create function public.untold_actor(p_actor_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case
    when coalesce(current_setting('orbit.agent', true), '') = 'true'
     and coalesce((select s.agent_notices from public.status_settings s
                    where s.account_id = p_actor_id), true)
    then null
    else p_actor_id
  end
$$;
revoke all on function public.untold_actor(uuid) from public, anon, authenticated;
grant execute on function public.untold_actor(uuid) to service_role;

create function public.set_agent_notices(p_on boolean)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  insert into public.status_settings (account_id, agent_notices, updated_at)
  values (auth.uid(), p_on, now())
  on conflict (account_id) do update
    set agent_notices = excluded.agent_notices, updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.set_agent_notices(boolean) from public, anon;
grant execute on function public.set_agent_notices(boolean) to authenticated;

-- 0145, plus the setting.
CREATE OR REPLACE FUNCTION public.get_my_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  v_team record;
  v_set  public.status_settings%rowtype;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select t.status_emoji, t.status_label, t.status_dnd, t.status_clear_at, t.status_updated_at
    into v_team
    from public.teams t
   where t.kind = 'person' and t.account_id = auth.uid()
   order by t.status_updated_at desc nulls last
   limit 1;
  select * into v_set from public.status_settings s where s.account_id = auth.uid();
  return jsonb_build_object(
    'emoji', v_team.status_emoji,
    'label', v_team.status_label,
    'clear_at', v_team.status_clear_at,
    'dnd', coalesce(v_team.status_dnd, false),
    'presets', coalesce(v_set.presets, '[]'::jsonb),
    'work_start', v_set.work_start,
    'work_end', v_set.work_end,
    'workdays', coalesce(v_set.workdays, '{1,2,3,4,5}'),
    'agent_notices', coalesce(v_set.agent_notices, true),
    'updated_at', greatest(v_team.status_updated_at, v_set.updated_at));
end;
$function$;

-- 0145's body; only who is left out changes, here and in the two below.
CREATE OR REPLACE FUNCTION public.notify_chat_mentions(p_actor_id uuid, p_board_id uuid, p_card_id uuid, p_body text, p_followers uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

-- A card description's mentions.
CREATE OR REPLACE FUNCTION public.notify_card_description_mentions(p_card_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_body     text;
  v_all      boolean;
  v_targets  uuid[];
  v_rows     jsonb;
  v_href     text;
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
  v_href := '/b/' || v_board_id || '?card=' || p_card_id;
  v_all := v_body ~* '\]\(all:everyone\)';

  -- The audience (a pure read — WITH is safe on the read side): the
  -- description's mention targets who can see the board, minus the
  -- author, each at their own per-card level.
  with
    direct as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(v_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.teams t on t.id = (m[1])::uuid and t.kind = 'person'
      join public.team_members tm on tm.team_id = t.id
    ),
    teamies as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(v_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.teams t on t.id = (m[1])::uuid and t.kind <> 'person'
      join public.team_members tm on tm.team_id = t.id
    ),
    audience as (
      -- The audience is ONLY the mention targets (an @all alone
      -- addresses nobody here) — minus the author.
      select u.uid,
             exists (select 1 from direct d where d.uid = u.uid) as is_direct,
             exists (select 1 from teamies t where t.uid = u.uid) as is_team
      from (select uid from direct union select uid from teamies) u
      where u.uid is distinct from public.untold_actor(auth.uid())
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
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select t, 'mention', p_card_id, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200), v_href
  from unnest(v_targets) as t
    ) as x(user_id, kind, card_id, board_id, actor_id, body, href)));

  -- The inserted rows, as descriptors for the web push fan-out.
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
           'board_id', v_board_id, 'actor_id', auth.uid(), 'subject_id', null,
           'subject_team_id', null, 'body', left(coalesce(v_body, ''), 200),
           'href', v_href)
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_targets) as t;
  return v_rows;
end;
$function$;

-- Assignees.
CREATE OR REPLACE FUNCTION public.notify_new_assignees(p_card_id uuid, p_prev uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- Every seat of a newly assigned team: a person's own, or a group's.
  select coalesce(array_agg(distinct tm.user_id), '{}'::uuid[]) into v_added
  from public.card_assignees a
  join public.team_members tm on tm.team_id = a.team_id
  where a.card_id = p_card_id
    and tm.user_id is distinct from public.untold_actor(auth.uid())
    and not (a.team_id = any (coalesce(p_prev, '{}'::uuid[])))
    -- a note only reaches someone who can see the board
    and public.user_board_access_for(v_board_id, tm.user_id) is not null;
  if array_length(v_added, 1) is null then
    return '[]'::jsonb;
  end if;

  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select t, 'assignment', p_card_id, v_board_id, auth.uid()
  from unnest(v_added) as t
    ) as x(user_id, kind, card_id, board_id, actor_id)));

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'assignment', 'card_id', p_card_id,
           'board_id', v_board_id, 'actor_id', auth.uid(), 'subject_id', null,
           'subject_team_id', null, 'body', null)
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_added) as t;
  return v_rows;
end;
$function$;
