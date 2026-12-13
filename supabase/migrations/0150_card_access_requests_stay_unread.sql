-- Opening a card no longer reads its access requests either (0148 did this for
-- boards): they stay in "Needs you" until someone answers them.
create or replace function public.mark_notifications_seen(p_card_id uuid default null, p_board_id uuid default null)
returns void
language sql
set search_path = public
as $$
  update public.notifications n set seen_at = now()
  where n.account_id = auth.uid()
    and n.seen_at is null
    and exists (
      select 1 from public.events e
      where e.id = n.event_id
        and e.kind <> 'access_request'
        and ((p_card_id is not null and e.card_id = p_card_id)
          or (p_card_id is null and e.board_id = p_board_id and e.card_id is null)))
$$;
