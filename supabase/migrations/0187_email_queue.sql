-- 0187: approved emails wait in one queue (ADR-0062). The next one starts some
-- hours after the last one went out, six unless changed; the terms and the policy come first, then
-- releases, then the blog. Who may ask to send does not matter: the turn is
-- decided here.
alter table public.news_emails
  add column finished_at timestamptz,
  add column send_now boolean not null default false;
comment on column public.news_emails.send_now is
  'Goes out before all others and waits for nothing, once it is approved.';
comment on column public.news_emails.finished_at is
  'Everybody who should get it has it. The queue goes on to the next one.';

-- What was approved before there was a queue went out then.
update public.news_emails set finished_at = now() where approved_at is not null;

-- One row: how long the queue waits between two emails.
create table public.news_email_settings (
  only_row  boolean primary key default true check (only_row),
  gap_hours integer not null default 6 check (gap_hours between 0 and 168)
);
insert into public.news_email_settings default values;
alter table public.news_email_settings enable row level security;
revoke all on public.news_email_settings from public, anon, authenticated;
grant select, update on public.news_email_settings to service_role;

-- The email that may go out now, or null.
create function public.news_email_turn()
returns text
language sql
stable
security definer
set search_path = public
as $$
  with waiting as (
    select n.key, n.approved_at, n.tested_at, n.created_at, n.send_now,
           case split_part(n.key, '-', 1) when 'policy' then 1 when 'release' then 2 else 3 end
             as place,
           exists (select 1 from public.news_email_deliveries d where d.email_key = n.key)
             as started
      from public.news_emails n
     where n.finished_at is null
  ), next as (
    select * from waiting where approved_at is not null
     order by send_now desc, started desc, place, created_at, key limit 1
  )
  select next.key from next
   where next.send_now or next.started
      or (not exists (select 1 from public.news_email_deliveries d
                       where greatest(d.sent_at, d.claimed_at) > now() - make_interval(
                         hours => (select s.gap_hours from public.news_email_settings s)))
          -- A more important one that still waits for its approval holds the
          -- others for a day. After that it counts as turned down.
          and not exists (select 1 from waiting w
                           where w.approved_at is null and w.place < next.place
                             and w.tested_at > now() - interval '1 day'))
$$;
revoke all on function public.news_email_turn() from public, anon, authenticated;
grant execute on function public.news_email_turn() to service_role;

-- 0168, plus the turn, and the end of an email.
create or replace function public.claim_news_email(p_key text, p_limit integer)
returns table (delivery_id uuid, address text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room integer;
begin
  -- One caller at a time, so that two never start two emails.
  perform pg_advisory_xact_lock(hashtext('news_emails'));
  if p_key is distinct from public.news_email_turn() then return; end if;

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

  update public.news_emails n set finished_at = now()
   where n.key = p_key
     and not exists (select 1 from public.news_email_people(p_key))
     and not exists (select 1 from public.news_email_deliveries d
                      where d.email_key = p_key and d.sent_at is null
                        and d.claimed_at > now() - interval '23 hours');
end;
$$;
