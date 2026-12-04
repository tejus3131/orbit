-- 0110: chat preference reads are scoped (card #248).
--
-- A chat preference row is its owner's private setting — which messages
-- of a board chat or a card's comments they want, from 'all' to 'none'.
-- The SELECT policy serves a user exactly their own rows. The
-- notification fan-out, which resolves each recipient's level while
-- posting under the author's JWT, reads those levels through
-- chat_audience_level: a narrow SECURITY DEFINER helper that returns
-- the level and nothing else, only for the audience of a board (the
-- people who can see it), and only for a caller who can see that board
-- too. The two level-resolving fan-outs — notify_chat_mentions (0104)
-- and notify_card_description_mentions (0101) — are rebuilt from their
-- latest definitions on top of it; their behaviour is unchanged, so a
-- saved level still wins over the default exactly as before.

-- ── the select policy: a user reads their own rows ───────────────────────
drop policy if exists chat_prefs_select_auth on public.chat_prefs;
create policy chat_prefs_select_own on public.chat_prefs
  for select using (user_id = auth.uid());

-- ── chat_audience_level: the fan-out's level reader ──────────────────────
-- The level-resolving fan-outs post under the author's JWT, so the
-- rows they read belong to the recipients. This helper is that read,
-- narrowed to what the fan-out needs: the level only (no other column),
-- only for people who can see the board — the audience both fan-outs
-- notify — and only when the caller can see the board as well (the
-- author is mid-write on it). Everyone else keeps reading their own
-- rows through the SELECT policy above.
create or replace function public.chat_audience_level(
  p_board_id uuid,
  p_card_id uuid,           -- null: the board chat's level; set: the card's
  p_user_id uuid
) returns text
language sql
security definer
set search_path = 'public'
stable
as $$
  select cp.level
  from public.chat_prefs cp
  where cp.user_id = p_user_id
    and cp.scope_type = (case when p_card_id is null then 'board' else 'card' end)
    and cp.scope_id = coalesce(p_card_id, p_board_id)
    -- the caller can see the board whose chat is being written
    and public.user_board_access(p_board_id) is not null
    and (p_card_id is null or exists (
          select 1 from public.cards c
           where c.id = p_card_id and c.board_id = p_board_id))
    -- and only the audience is in scope: people who can see the board
    and (
      exists (select 1 from public.board_access ba
              where ba.board_id = p_board_id and ba.user_id = p_user_id)
      or exists (select 1 from public.boards b
                 where b.id = p_board_id and b.owner_id = p_user_id)
      or exists (select 1 from public.boards b
                 join public.workspace_members wm on wm.workspace_id = b.workspace_id
                 where b.id = p_board_id and wm.user_id = p_user_id
                   and wm.role in ('owner', 'admin'))
      or exists (select 1 from public.team_members tm
                 join public.board_team_access bta on bta.team_id = tm.team_id
                 where bta.board_id = p_board_id and tm.user_id = p_user_id)
    )
$$;

revoke execute on function public.chat_audience_level(uuid, uuid, uuid) from public, anon;
grant  execute on function public.chat_audience_level(uuid, uuid, uuid) to authenticated, service_role;

-- ── notify_card_description_mentions: latest definition 0101 ───────────
-- Parse [x](user:uuid) / [x](team:uuid) / [All](all:everyone) chips out of
-- a card's NEW description and notify the accessible targets, respecting
-- each person's per-card chat level (default mentions_team) through
-- chat_audience_level (0110). Returns the inserted rows as jsonb
-- descriptors (user_id, kind, card_id, board_id, actor_id, body) for
-- the web push fan-out.
create or replace function public.notify_card_description_mentions(
  p_actor_id uuid,
  p_board_id uuid,
  p_card_id uuid,
  p_body text
) returns jsonb
language plpgsql
security invoker
set search_path to public
as $$
declare
  v_all boolean := p_body ~* '\]\(all:everyone\)';
  v_targets uuid[];
  v_rows jsonb;
begin
  -- Callable through PostgREST like the ops that use it, so it pins the
  -- actor to the JWT subject the same way (ADR-5).
  if not public.mcp_caller_ok(p_actor_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;

  -- The audience (a pure read — WITH is safe on the read side).
  with
    direct as (
      select distinct (m[1])::uuid as uid
      from regexp_matches(coalesce(p_body, ''),
                          '\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
    ),
    teamies as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(p_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.team_members tm on tm.team_id = (m[1])::uuid
    ),
    audience as (
      -- The app's audience is ONLY the mention targets (an @all alone
      -- addresses nobody here) — minus the author.
      select u.uid,
             exists (select 1 from direct d where d.uid = u.uid) as is_direct,
             exists (select 1 from teamies t where t.uid = u.uid) as is_team
      from (select uid from direct union select uid from teamies) u
      where u.uid is distinct from p_actor_id
    ),
    accessible as (
      -- Mirror the app's filterInaccessible (the user_board_access
      -- rules): a mention that lands on someone who cannot see the
      -- board must not notify.
      select a.uid, a.is_direct, a.is_team,
             coalesce(public.chat_audience_level(p_board_id, p_card_id, a.uid),
                      'mentions_team') as level
      from audience a
      where exists (select 1 from public.board_access ba
                     where ba.board_id = p_board_id and ba.user_id = a.uid)
         or exists (select 1 from public.boards b
                    where b.id = p_board_id and b.owner_id = a.uid)
         or exists (select 1 from public.boards b
                    join public.workspace_members wm on wm.workspace_id = b.workspace_id
                    where b.id = p_board_id and wm.user_id = a.uid
                      and wm.role in ('owner', 'admin'))
         or exists (select 1 from public.team_members tm
                    join public.board_team_access bta on bta.team_id = tm.team_id
                    where bta.board_id = p_board_id and tm.user_id = a.uid)
    )
  select coalesce(array_agg(c.uid order by c.uid), '{}'::uuid[])
  into v_targets
  from accessible c
  where c.level <> 'none'
    and (c.is_direct or v_all or (c.is_team and c.level in ('mentions_team', 'all')));

  if array_length(v_targets, 1) is null then
    return '[]'::jsonb;
  end if;

  -- The loud rows: a PLAIN insert-select over the resolved targets —
  -- never a data-modifying CTE (an INSERT inside a CTE fails the
  -- notifications RLS WITH CHECK, which reads the caller's JWT).
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select t, 'mention', p_card_id, p_board_id, p_actor_id,
         left(coalesce(p_body, ''), 200)
  from unnest(v_targets) as t;

  -- The inserted rows, as descriptors for the web push fan-out (the
  -- same set the insert just wrote).
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
           'board_id', p_board_id, 'actor_id', p_actor_id,
           'body', left(coalesce(p_body, ''), 200))
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_targets) as t;
  return v_rows;
end;
$$;

revoke execute on function public.notify_card_description_mentions(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.notify_card_description_mentions(uuid, uuid, uuid, text) to authenticated, service_role;

-- ── notify_chat_mentions: latest definition 0104 ────────────────────────
-- Loud 'mention' rows for direct + team + @all targets, quiet 'chat'
-- rows for level-'all' subscribers, nothing for 'none'. The audience is
-- the workspace's members who can see the board (the app's
-- filterInaccessible, inverted); levels are read through
-- chat_audience_level (0110) — the audience-scoped level reader — so a
-- saved pref always wins, exactly as the app's chatLevelFor resolved
-- it. Returns the loud rows as jsonb descriptors for the web push
-- fan-out plus the withheld report: mentioned people/teams that cannot
-- be notified. Best effort by contract — the caller wraps the call.
create or replace function public.notify_chat_mentions(
  p_actor_id uuid,
  p_board_id uuid,
  p_card_id uuid,          -- null: board chat; set: a card's comments
  p_body text,
  p_followers uuid[] default '{}'::uuid[]   -- card creator + assignees
) returns jsonb
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  v_all     boolean;
  v_targets uuid[];
  v_quiet   uuid[];
  v_ws      uuid;
  v_rows    jsonb;
begin
  -- Callable through PostgREST like the ops that use it, so it pins
  -- the actor to the JWT subject the same way (ADR-5).
  if not public.mcp_caller_ok(p_actor_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;

  select b.workspace_id into v_ws from public.boards b where b.id = p_board_id;
  if v_ws is null then
    return jsonb_build_object('loud', '[]'::jsonb,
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
        and (
          exists (select 1 from public.board_access ba
                  where ba.board_id = p_board_id and ba.user_id = wm.user_id)
          or exists (select 1 from public.boards b
                     where b.id = p_board_id and b.owner_id = wm.user_id)
          or wm.role in ('owner', 'admin')
          or exists (select 1 from public.team_members tm
                     join public.board_team_access bta on bta.team_id = tm.team_id
                     where bta.board_id = p_board_id and tm.user_id = wm.user_id)
        )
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

  -- The loud rows: a PLAIN insert-select over the resolved targets —
  -- never a data-modifying CTE (an INSERT inside a CTE fails the
  -- notifications RLS WITH CHECK, which reads the caller's JWT).
  if array_length(v_targets, 1) > 0 then
    insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
    select distinct on (t) t, 'mention', p_card_id, p_board_id, p_actor_id,
           left(coalesce(p_body, ''), 200)
    from unnest(v_targets) as t;
  end if;
  -- The quiet rows (the inbox's chat section — never pushed).
  if array_length(v_quiet, 1) > 0 then
    insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
    select distinct on (t) t, 'chat', p_card_id, p_board_id, p_actor_id,
           left(coalesce(p_body, ''), 200)
    from unnest(v_quiet) as t;
  end if;

  -- The withheld report: mentioned people who cannot see the board,
  -- and mentioned teams with no accessible member at all.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.ref, 'name',
             coalesce(nullif(pr.display_name, ''), split_part(pr.email, '@', 1), 'someone'))
           order by x.ref), '[]'::jsonb)
  into v_rows
  from (select distinct ref from public.parse_mentions(p_body) pm
        where pm.kind = 'user' and ref is distinct from p_actor_id) x
  left join public.profiles pr on pr.id = x.ref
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
               'body', left(coalesce(p_body, ''), 200))
             order by t)
      from unnest(v_targets) as t), '[]'::jsonb),
    'withheld_users', v_rows,
    'withheld_teams', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.ref, 'name', coalesce(te.name, 'a team')) order by x.ref)
      from (select distinct ref from public.parse_mentions(p_body) pm
            where pm.kind = 'team') x
      left join public.teams te on te.id = x.ref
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

revoke execute on function public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[]) from public, anon;
grant  execute on function public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[]) to authenticated, service_role;
