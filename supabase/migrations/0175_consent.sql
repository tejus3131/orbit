-- What a person agreed to belongs to their account, not to one browser
-- (ADR-0044): the terms, which are needed to use Orbit, and being recorded,
-- which is not.

create table public.account_consents (
  account_id           uuid primary key references public.accounts(id) on delete cascade,
  -- The version they accepted (src/lib/consent-rules.ts). An older one, or none,
  -- brings the welcome page back.
  terms_version        text,
  terms_accepted_at    timestamptz,
  -- Null means never asked, which counts as no.
  tracking             boolean,
  tracking_answered_at timestamptz,
  -- How often they said no: it decides when we may ask again.
  tracking_refusals    integer not null default 0
);
alter table public.account_consents enable row level security;
revoke all on public.account_consents from public, anon, authenticated;
grant select on public.account_consents to authenticated;
grant select on public.account_consents to service_role;
create policy account_consents_own on public.account_consents
  for select to authenticated using (account_id = (select auth.uid()));

-- The proof: every answer, when and on which page. Nobody reads it in the app.
create table public.consent_log (
  id         bigint generated always as identity primary key,
  account_id uuid not null references public.accounts(id) on delete cascade,
  what       text not null check (what in ('terms', 'tracking')),
  answer     text not null check (char_length(answer) <= 32),
  place      text not null check (place in ('welcome', 'again', 'settings')),
  country    text check (country ~ '^[A-Z0-9]{2}$'),
  created_at timestamptz not null default now()
);
create index consent_log_account_id_idx on public.consent_log (account_id);
alter table public.consent_log enable row level security;
revoke all on public.consent_log from public, anon, authenticated;

-- Null leaves an answer as it was.
create function public.save_consent(
  p_terms_version text, p_tracking boolean, p_place text, p_country text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  insert into public.account_consents (account_id) values (v_me) on conflict do nothing;
  if p_terms_version is not null then
    update public.account_consents
       set terms_version = p_terms_version, terms_accepted_at = now()
     where account_id = v_me;
    insert into public.consent_log (account_id, what, answer, place, country)
    values (v_me, 'terms', p_terms_version, p_place, p_country);
  end if;
  if p_tracking is not null then
    update public.account_consents
       set tracking = p_tracking,
           tracking_answered_at = now(),
           tracking_refusals = case
             when p_tracking then 0
             -- Turning it off after a yes is a choice, not a "not now": it
             -- starts at the longest wait.
             when tracking then 4
             else least(tracking_refusals + 1, 100) end
     where account_id = v_me;
    insert into public.consent_log (account_id, what, answer, place, country)
    values (v_me, 'tracking', case when p_tracking then 'yes' else 'no' end, p_place, p_country);
  end if;
end;
$$;
revoke all on function public.save_consent(text, boolean, text, text) from public, anon;
grant execute on function public.save_consent(text, boolean, text, text) to authenticated;

-- A deleted account takes its analytics along. Only the web server can reach
-- PostHog, so the id waits here until it did (src/server/analytics-erasure.ts).
create table public.analytics_erasures (
  account_id uuid primary key,
  deleted_at timestamptz not null default now(),
  claimed_at timestamptz
);
alter table public.analytics_erasures enable row level security;
revoke all on public.analytics_erasures from public, anon, authenticated;

create function public.queue_analytics_erasure()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.analytics_erasures (account_id) values (old.id) on conflict do nothing;
  return old;
end;
$$;
revoke all on function public.queue_analytics_erasure() from public, anon, authenticated;
create trigger queue_analytics_erasure
  after delete on public.accounts
  for each row execute function public.queue_analytics_erasure();

-- An hour after the deletion, so that events still on their way have arrived.
-- One that was claimed and not finished comes back after another hour.
create function public.claim_analytics_erasures()
returns setof uuid
language sql
security definer
set search_path = public
as $$
  update public.analytics_erasures e set claimed_at = now()
   where e.account_id in (
     select account_id from public.analytics_erasures
      where deleted_at < now() - interval '1 hour'
        and (claimed_at is null or claimed_at < now() - interval '1 hour')
      order by deleted_at limit 100 for update skip locked)
  returning e.account_id
$$;
create function public.finish_analytics_erasures(p_account_ids uuid[])
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.analytics_erasures where account_id = any(p_account_ids)
$$;
revoke all on function public.claim_analytics_erasures(), public.finish_analytics_erasures(uuid[])
  from public, anon, authenticated;
grant execute on function public.claim_analytics_erasures(), public.finish_analytics_erasures(uuid[])
  to service_role;
