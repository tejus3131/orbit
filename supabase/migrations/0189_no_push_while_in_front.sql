-- 0189: no push to any device while Orbit is in front of the person.
--
-- A page says so while it is visible, focused and used, and says it again every
-- 45 seconds (src/lib/in-front.ts). src/server/push.ts asks here before it sends.
-- It lapses after 75 seconds: a page that ended without a word holds back no more
-- than that.
create table public.pages_in_front (
  page uuid primary key,
  account_id uuid not null references public.accounts (id) on delete cascade,
  until timestamptz not null
);
create index pages_in_front_account_idx on public.pages_in_front (account_id);
alter table public.pages_in_front enable row level security;
revoke all on public.pages_in_front from public, anon, authenticated;
grant select on public.pages_in_front to service_role;

create function public.set_in_front(p_page uuid, p_here boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'not signed in');
  end if;
  delete from public.pages_in_front
   where account_id = auth.uid() and (until < now() or (page = p_page and not p_here));
  if p_here then
    insert into public.pages_in_front (page, account_id, until)
    values (p_page, auth.uid(), now() + interval '75 seconds')
    on conflict (page) do update set until = excluded.until
      where pages_in_front.account_id = excluded.account_id;
  end if;
end $$;
revoke all on function public.set_in_front(uuid, boolean) from public, anon;
grant execute on function public.set_in_front(uuid, boolean) to authenticated;
