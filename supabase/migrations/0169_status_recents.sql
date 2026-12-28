-- A status has an emoji and a text, saved ones remember when they clear, and the
-- last few used come back to pick again.
--
-- Saving a ninth status dropped it without a word. The ceiling is 20 now, and
-- reaching it is an answer.

alter table public.status_settings add column recents jsonb not null default '[]'::jsonb;

-- When a status clears, as it was chosen: minutes, `today` (until midnight where
-- the person is), or nothing for "stays". `minutes` alone is what agents send.
create function public.status_after(p_arg jsonb)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_after text := coalesce(
    case when p_arg ? 'after' then p_arg->>'after' else p_arg->>'minutes' end, '');
begin
  if v_after !~ '^(today|[0-9]{0,5})$' then
    perform public.orb_raise('VALIDATION', 'unknown time to clear the status');
  end if;
  return v_after;
end;
$$;
revoke all on function public.status_after(jsonb) from public, anon;
grant execute on function public.status_after(jsonb) to authenticated, service_role;

-- 0145, plus: both or neither, and the recent ones. Neither clears the status,
-- and may still set do not disturb.
create or replace function public.set_my_status(p_arg jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_emoji   text := nullif(p_arg->>'emoji', '');
  v_label   text := nullif(left(coalesce(p_arg->>'label', ''), 60), '');
  v_dnd     boolean := coalesce((p_arg->>'dnd')::boolean, false);
  v_clear_at timestamptz :=
    -- Full write (0121's rule): every call settles the self-clearing
    -- window — now + minutes when positive, NULL ("until removed")
    -- otherwise — so a re-set after an expired window revives.
    case when coalesce((p_arg->>'minutes')::int, 0) > 0
         then now() + make_interval(mins => (p_arg->>'minutes')::int) end;
  v_after   text := public.status_after(p_arg);
  v_recent  jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if (v_emoji is null) <> (v_label is null) then
    perform public.orb_raise('VALIDATION', 'A status needs an emoji and a text');
  end if;
  perform set_config('orbit.seating', 'on', true);
  update public.teams t
     set status_emoji = v_emoji,
         status_label = v_label,
         status_dnd   = v_dnd,
         status_clear_at = v_clear_at
   where t.kind = 'person' and t.account_id = auth.uid()
     and exists (select 1 from public.team_members s where s.team_id = t.id);
  perform set_config('orbit.seating', '', true);
  if v_label is null then return; end if;
  -- The last five, newest first, to pick again.
  v_recent := jsonb_build_object('emoji', v_emoji, 'label', v_label, 'dnd', v_dnd, 'after', v_after);
  insert into public.status_settings (account_id, recents, updated_at)
  values (auth.uid(), jsonb_build_array(v_recent), now())
  on conflict (account_id) do update set
    recents = jsonb_path_query_array(v_recent || coalesce((
      select jsonb_agg(e order by n)
        from jsonb_array_elements(public.status_settings.recents) with ordinality as t(e, n)
       where e->>'emoji' <> v_emoji or e->>'label' <> v_label), '[]'::jsonb), '$[0 to 4]'),
    updated_at = now();
end;
$$;

-- 0145, plus: both, when it clears, and an honest ceiling.
create or replace function public.mcp_save_status_preset(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_emoji text := nullif(p_arg->>'emoji', '');
  v_label text := nullif(left(p_arg->>'label', 60), '');
  v_after text := public.status_after(p_arg);
  v_dnd boolean := coalesce((p_arg->>'dnd')::boolean, false);
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_op_ok(p_ws_ops, 'save_status_preset', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  if v_emoji is null or v_label is null then
    perform public.orb_raise('VALIDATION', 'A status needs an emoji and a text');
  end if;
  -- Full: say so. The new one used to vanish without a word.
  if (select count(*) from public.status_settings s, jsonb_array_elements(s.presets) e
       where s.account_id = p_user_id
         and not (e->>'emoji' is not distinct from v_emoji
                  and e->>'label' is not distinct from v_label)) >= 20 then
    perform public.orb_raise('VALIDATION', 'You can save 20 statuses. Delete one first');
  end if;
  insert into public.status_settings (account_id, presets, updated_at)
  values (p_user_id, jsonb_build_array(jsonb_build_object(
            'emoji', v_emoji, 'label', v_label, 'dnd', v_dnd, 'after', v_after)), now())
  on conflict (account_id) do update set
    presets = coalesce((
        select jsonb_agg(elem order by ord)
        from jsonb_array_elements(public.status_settings.presets) with ordinality as t(elem, ord)
        where not ((elem->'emoji') is not distinct from to_jsonb(v_emoji)
                  and (elem->'label') is not distinct from to_jsonb(v_label))
      ), '[]'::jsonb)
      || jsonb_build_object('emoji', v_emoji, 'label', v_label, 'dnd', v_dnd, 'after', v_after),
    updated_at = now();
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('presets',
    (select presets from public.status_settings where account_id = p_user_id)));

end;
$$;

-- 0168, plus the recent ones.
create or replace function public.get_my_status()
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
    'recents', coalesce(v_set.recents, '[]'::jsonb),
    'work_start', v_set.work_start,
    'work_end', v_set.work_end,
    'workdays', coalesce(v_set.workdays, '{1,2,3,4,5}'),
    'agent_notices', coalesce(v_set.agent_notices, true),
    'news_emails', coalesce(v_set.news_emails, true),
    'updated_at', greatest(v_team.status_updated_at, v_set.updated_at));
end;
$function$;
