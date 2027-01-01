-- A setting nobody touched can get its value from a flag, so a default can be
-- changed, or tried on half the people, without a release (src/lib/setting-defaults.ts).
-- What counts, in order: the person's own choice, the default they were given,
-- the one built in here.

create table public.setting_defaults (
  account_id uuid not null references public.accounts(id) on delete cascade,
  key        text not null check (key in ('agent_notices', 'priority_colors')),
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (account_id, key)
);
alter table public.setting_defaults enable row level security;
revoke all on public.setting_defaults from public, anon, authenticated;
grant select on public.setting_defaults to authenticated;
create policy setting_defaults_own on public.setting_defaults
  for select to authenticated using (account_id = (select auth.uid()));

-- Null means "never chosen". Until now both columns were filled in for everyone.
-- A saved agent_notices stays: only people who saved something about their
-- status have a row, and any of them may have picked it. Every account has
-- priority_colors, so "off" there says nothing about a choice and becomes null;
-- it still means off until a flag says otherwise.
alter table public.status_settings
  alter column agent_notices drop not null,
  alter column agent_notices drop default;
alter table public.accounts
  alter column priority_colors drop not null,
  alter column priority_colors drop default;
update public.accounts set priority_colors = null where not priority_colors;

create function public.given_default(p_account_id uuid, p_key text)
returns boolean
language sql
stable
set search_path = public
as $$
  select (d.value #>> '{}')::boolean from public.setting_defaults d
   where d.account_id = p_account_id and d.key = p_key
$$;
revoke all on function public.given_default(uuid, text) from public, anon;
grant execute on function public.given_default(uuid, text) to authenticated, service_role;

-- Keep the defaults the flags give a person. Null takes one away again.
create function public.give_setting_defaults(p_account_id uuid, p_values jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.setting_defaults d
   where d.account_id = p_account_id and p_values->d.key = 'null'::jsonb;
  insert into public.setting_defaults as d (account_id, key, value)
  select p_account_id, v.key, v.value from jsonb_each(p_values) v
   where v.value <> 'null'::jsonb
     and exists (select 1 from public.accounts a where a.id = p_account_id)
  on conflict (account_id, key) do update set value = excluded.value, updated_at = now()
    where d.value is distinct from excluded.value;
end;
$$;
revoke all on function public.give_setting_defaults(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.give_setting_defaults(uuid, jsonb) to service_role;

-- 0151, with the given default between the choice and the built-in one.
create or replace function public.untold_actor(p_actor_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case
    when coalesce(current_setting('orbit.agent', true), '') = 'true'
     and coalesce((select s.agent_notices from public.status_settings s
                    where s.account_id = p_actor_id),
                  public.given_default(p_actor_id, 'agent_notices'), true)
    then null
    else p_actor_id
  end
$$;

-- 0170, the same change.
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
    'agent_notices', coalesce(v_set.agent_notices, public.given_default(auth.uid(), 'agent_notices'), true),
    'news_emails', coalesce(v_set.news_emails, true),
    'updated_at', greatest(v_team.status_updated_at, v_set.updated_at));
end;
$function$;
