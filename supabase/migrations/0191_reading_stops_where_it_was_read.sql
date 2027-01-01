-- 0191: reading a conversation up to a message leaves the notices of later ones.
--
-- A page says what was read up to a second later (src/lib/conversations/
-- store.ts). A message that came in between was not seen, but its notice was
-- marked read with the rest: it vanished from the page, and a push held back
-- for it was never sent. A notice is made together with its message, so one
-- from before the next message belongs to what was read. No row changes.
CREATE OR REPLACE FUNCTION public.read_conversation(p_channel_id uuid, p_seq bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me uuid;
begin
  if public.user_channel_access(p_channel_id) is null then return; end if;
  select a.team_id into v_me from public.channel_access a
   join public.channels c on c.id = a.channel_id and c.kind in ('channel', 'dm')
   where a.channel_id = p_channel_id and a.team_id = public.person_of(c.workspace_id, auth.uid());
  update public.notifications n set seen_at = now() from public.events e
   where e.id = n.event_id and e.channel_id = p_channel_id and n.account_id = auth.uid() and n.seen_at is null
     and not exists (select 1 from public.messages m
                      where m.channel_id = p_channel_id and m.seq > p_seq and m.deleted_at is null
                        and m.created_at <= e.created_at);
  if v_me is null then return; end if;
  insert into public.channel_state (channel_id, team_id, last_read_seq)
  select p_channel_id, v_me, least(p_seq, c.last_seq) from public.channels c where c.id = p_channel_id
  on conflict (channel_id, team_id) do update
    set last_read_seq = excluded.last_read_seq, updated_at = now()
    where excluded.last_read_seq > public.channel_state.last_read_seq;
  if found then
    perform public.conversation_changed_for(auth.uid(), p_channel_id, 'update');
  end if;
end;
$function$;
