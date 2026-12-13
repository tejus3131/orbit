-- 0149: a mention written in a card's description opens the card itself.
--
-- A mention without an href is taken to be in the conversation, and its
-- link opens the card on Comments. This one names its own address, so it
-- opens on Details, where the mention is. Only the href is new.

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
