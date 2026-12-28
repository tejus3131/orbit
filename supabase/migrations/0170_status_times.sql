-- A status can last until a chosen time, and can start later. One waits per
-- person, next to the status of now, and takes over when its time comes.

alter table public.status_settings add column scheduled jsonb;
create index status_settings_scheduled on public.status_settings (account_id)
  where scheduled is not null;

-- Saved, recent and planned statuses are nobody else's business. Every signed-in
-- person could read the rows of all others; nothing ever needed that.
drop policy status_settings_select_auth on public.status_settings;
create policy status_settings_select_own on public.status_settings
  for select using (account_id = (select auth.uid()));

-- A time from outside: a real one, within a year.
create function public.status_time(p_time text)
returns timestamptz
language plpgsql
stable
set search_path = public
as $$
declare
  v_time timestamptz;
begin
  begin
    v_time := nullif(p_time, '')::timestamptz;
  exception when others then
    perform public.orb_raise('VALIDATION', 'unknown time for the status');
  end;
  if v_time > now() + interval '1 year' then
    perform public.orb_raise('VALIDATION', 'A status can be planned for one year at most');
  end if;
  return v_time;
end;
$$;
revoke all on function public.status_time(text) from public, anon;
grant execute on function public.status_time(text) to authenticated, service_role;

-- 0169, plus the week.
create or replace function public.status_after(p_arg jsonb)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_after text := coalesce(
    case when p_arg ? 'after' then p_arg->>'after' else p_arg->>'minutes' end, '');
begin
  if v_after !~ '^(today|week|[0-9]{0,5})$' then
    perform public.orb_raise('VALIDATION', 'unknown time to clear the status');
  end if;
  return v_after;
end;
$$;

-- 0169, plus: until a time, from a time, and dropping the one that waits.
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
  v_starts  timestamptz := public.status_time(p_arg->>'starts_at');
  v_ends    timestamptz := public.status_time(p_arg->>'clear_at');
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if coalesce((p_arg->>'cancel_scheduled')::boolean, false) then
    update public.status_settings set scheduled = null, updated_at = now()
     where account_id = auth.uid();
    return;
  end if;
  if v_ends <= greatest(now(), v_starts) then
    perform public.orb_raise('VALIDATION', 'The status must end after it starts, and not in the past');
  end if;
  v_clear_at := coalesce(v_ends, v_clear_at);
  if (v_emoji is null) <> (v_label is null) then
    perform public.orb_raise('VALIDATION', 'A status needs an emoji and a text');
  end if;
  -- For later: it waits, and the status of now stays.
  if v_starts > now() then
    if v_label is null then
      perform public.orb_raise('VALIDATION', 'A status needs an emoji and a text');
    end if;
    insert into public.status_settings (account_id, scheduled, updated_at)
    values (auth.uid(), jsonb_build_object('emoji', v_emoji, 'label', v_label, 'dnd', v_dnd,
              'starts_at', v_starts, 'clear_at', v_ends), now())
    on conflict (account_id) do update
      set scheduled = excluded.scheduled, updated_at = excluded.updated_at;
    return;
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

-- 0169, plus the one that waits.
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
    'scheduled', v_set.scheduled,
    'work_start', v_set.work_start,
    'work_end', v_set.work_end,
    'workdays', coalesce(v_set.workdays, '{1,2,3,4,5}'),
    'agent_notices', coalesce(v_set.agent_notices, true),
    'news_emails', coalesce(v_set.news_emails, true),
    'updated_at', greatest(v_team.status_updated_at, v_set.updated_at));
end;
$function$;

-- 0145, plus the one that waits.
create or replace function public.mcp_set_status(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'set_status', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;
  perform public.set_my_status(p_arg);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'emoji', nullif(p_arg->>'emoji', ''),
    'label', nullif(left(coalesce(p_arg->>'label', ''), 60), ''),
    'dnd', coalesce((p_arg->>'dnd')::boolean, false),
    'scheduled', (select s.scheduled from public.status_settings s where s.account_id = p_user_id)));

end;
$$;

create function public.start_scheduled_statuses()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
begin
  perform set_config('orbit.seating', 'on', true);
  for v_row in
    select s.account_id, s.scheduled from public.status_settings s
     where s.scheduled is not null and (s.scheduled->>'starts_at')::timestamptz <= now()
     for update skip locked
  loop
    -- One that is over already, after an outage, is dropped.
    if coalesce((v_row.scheduled->>'clear_at')::timestamptz > now(), true) then
      update public.teams t
         set status_emoji = v_row.scheduled->>'emoji',
             status_label = v_row.scheduled->>'label',
             status_dnd   = (v_row.scheduled->>'dnd')::boolean,
             status_clear_at = (v_row.scheduled->>'clear_at')::timestamptz
       where t.kind = 'person' and t.account_id = v_row.account_id
         and exists (select 1 from public.team_members m where m.team_id = t.id);
    end if;
    update public.status_settings set scheduled = null, updated_at = now()
     where account_id = v_row.account_id;
  end loop;
  perform set_config('orbit.seating', '', true);
end;
$$;
revoke all on function public.start_scheduled_statuses() from public, anon, authenticated;
grant execute on function public.start_scheduled_statuses() to service_role;

select cron.schedule('start-scheduled-statuses', '* * * * *',
                     'select public.start_scheduled_statuses()');
-- A job every minute writes a log row every minute.
select cron.schedule('trim-cron-log', '23 17 * * *',
                     $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);
