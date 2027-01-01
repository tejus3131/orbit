-- 0190: a page in front lapses after 20 seconds instead of 75.
--
-- It says so every 12 seconds now (src/lib/in-front.ts). A push that was held
-- back is looked at again after 21 (src/server/push.ts): by then a page that
-- ended without a word, as on a phone, holds back nothing. No row changes.
create or replace function public.set_in_front(p_page uuid, p_here boolean)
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
    values (p_page, auth.uid(), now() + interval '20 seconds')
    on conflict (page) do update set until = excluded.until
      where pages_in_front.account_id = excluded.account_id;
  end if;
end $$;
