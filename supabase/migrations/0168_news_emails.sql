-- News by email: a release, or a change of the terms or the privacy policy.
-- ADR-0042.
--
-- The "Send emails" workflow writes the text here, and marks it approved after
-- the maintainer said yes. The app sends what is approved and nothing else, so
-- the route that sends needs no secret: anyone may call it, and it can only do
-- what was approved, once per person.

alter table public.status_settings
  add column news_emails boolean not null default true;

create table public.news_emails (
  key         text primary key check (key ~ '^(release|policy)-[0-9][0-9.-]*$'),
  subject     text not null,
  html        text not null,
  plain       text not null,
  -- The copy to our own address, so that somebody reads it before it goes out.
  tested_at   timestamptz,
  approved_at timestamptz,
  created_at  timestamptz not null default now()
);

create table public.news_email_deliveries (
  -- Also the secret in the unsubscribe link.
  id         uuid primary key default gen_random_uuid(),
  email_key  text not null references public.news_emails (key) on delete cascade,
  account_id uuid not null references public.accounts (id) on delete cascade,
  claimed_at timestamptz not null default now(),
  sent_at    timestamptz,
  unique (email_key, account_id)
);
create index news_email_deliveries_account_id_idx on public.news_email_deliveries (account_id);
create index news_email_deliveries_claimed_at_idx on public.news_email_deliveries (claimed_at);

alter table public.news_emails enable row level security;
alter table public.news_email_deliveries enable row level security;
revoke all on public.news_emails, public.news_email_deliveries from public, anon, authenticated;
grant select, insert, update on public.news_emails, public.news_email_deliveries to service_role;

-- Who should still get an approved email. A change of the policy concerns
-- everybody. News can be turned off.
create function public.news_email_people(p_key text)
returns table (account_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select a.id
    from public.news_emails n
    join public.accounts a on a.created_at < n.approved_at
    left join public.status_settings s on s.account_id = a.id
   where n.key = p_key
     and (p_key like 'policy-%' or coalesce(s.news_emails, true))
     and not exists (select 1 from public.account_deletions x where x.account_id = a.id)
     and not exists (select 1 from public.news_email_deliveries d
                      where d.email_key = p_key and d.account_id = a.id)
   order by a.created_at
$$;

-- The next few people who should get an approved email. The daily ceiling
-- leaves half of the mail provider's 100 a day for sign-in links.
--
-- A delivery without `sent_at` was claimed by a call that failed or died. It
-- comes back after two minutes, for as long as the provider still knows its
-- idempotency key (24 hours), so a second try never sends twice.
create function public.claim_news_email(p_key text, p_limit integer)
returns table (delivery_id uuid, address text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_approved timestamptz;
  v_room     integer;
begin
  select n.approved_at into v_approved
    from public.news_emails n where n.key = p_key for update;
  if v_approved is null then return; end if;

  return query
    update public.news_email_deliveries d set sent_at = null
      from public.accounts a
     where a.id = d.account_id and d.email_key = p_key and d.sent_at is null
       and d.claimed_at between now() - interval '23 hours' and now() - interval '2 minutes'
    returning d.id, a.email;

  select 50 - count(*) into v_room
    from public.news_email_deliveries d where d.claimed_at > now() - interval '24 hours';

  return query
    with added as (
      insert into public.news_email_deliveries (email_key, account_id)
      select p_key, p.account_id from public.news_email_people(p_key) p
       limit greatest(0, least(p_limit, v_room))
      returning id, news_email_deliveries.account_id
    )
    select added.id, a.email from added join public.accounts a on a.id = added.account_id;
end;
$$;

create function public.finish_news_email(p_delivery uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.news_email_deliveries set sent_at = now() where id = p_delivery;
$$;

-- The one test copy: true for the first caller only.
create function public.claim_news_email_test(p_key text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.news_emails set tested_at = now() where key = p_key and tested_at is null;
  return found;
end;
$$;

-- From the link in an email: no sign-in, the id is the proof.
create function public.unsubscribe_news(p_delivery uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.status_settings (account_id, news_emails, updated_at)
  select d.account_id, false, now() from public.news_email_deliveries d where d.id = p_delivery
  on conflict (account_id) do update
    set news_emails = false, updated_at = excluded.updated_at;
  return found;
end;
$$;

revoke all on function public.news_email_people(text), public.claim_news_email(text, integer),
  public.finish_news_email(uuid),
  public.claim_news_email_test(text), public.unsubscribe_news(uuid)
  from public, anon, authenticated;
grant execute on function public.news_email_people(text), public.claim_news_email(text, integer),
  public.finish_news_email(uuid),
  public.claim_news_email_test(text), public.unsubscribe_news(uuid)
  to service_role;

create function public.set_news_emails(p_on boolean)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  insert into public.status_settings (account_id, news_emails, updated_at)
  values (auth.uid(), p_on, now())
  on conflict (account_id) do update
    set news_emails = excluded.news_emails, updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.set_news_emails(boolean) from public, anon;
grant execute on function public.set_news_emails(boolean) to authenticated;

-- 0151, plus the setting.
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
    'news_emails', coalesce(v_set.news_emails, true),
    'updated_at', greatest(v_team.status_updated_at, v_set.updated_at));
end;
$function$;
