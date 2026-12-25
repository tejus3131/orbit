-- 0161: a card that starts to wait for a person tells them, and Home can list
-- every card that waits for the reader.
--
-- Asking (0158, 0159) marked the card and told nobody: a person learned of it
-- by opening the board. The notice comes from the card itself, so every way
-- to ask is covered.

alter table public.events drop constraint events_notice_kind;
alter table public.events add constraint events_notice_kind check (
  audience = 'board' or kind in (
    'mention', 'assignment', 'comment', 'chat', 'invite',
    'access_request', 'access_provided', 'access_denied', 'access_granted', 'access_revoked',
    'role_changed', 'team_added', 'team_removed', 'workspace_purged',
    'member_joined', 'member_left', 'waiting'));

create index cards_needs_you_idx on public.cards (board_id) where needs_you;

-- Told: the person the agent works for, and whoever is on the card. One unread
-- notice per card, saying the newest question. It is read for everyone once the
-- card no longer waits, whoever answered.
create function public.notify_waiting()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asked text;
  v_told  uuid[];
begin
  if not new.needs_you then
    update public.notifications n set seen_at = now()
      from public.events e
     where e.id = n.event_id and e.card_id = new.id and e.kind = 'waiting' and n.seen_at is null;
    return null;
  end if;
  select q->>'question' into v_asked
    from jsonb_array_elements(new.questions) with ordinality t(q, n)
   where not q ? 'answer'
     and not exists (select 1 from jsonb_array_elements(old.questions) o where o->>'id' = q->>'id')
   order by n desc limit 1;
  if old.needs_you and v_asked is null then
    return null;
  end if;

  select array_agg(distinct x.account) into v_told
    from (select auth.uid() as account
          union
          select tm.user_id from public.card_assignees a
            join public.team_members tm on tm.team_id = a.team_id
           where a.card_id = new.id) x
   where x.account is not null
     and x.account is distinct from public.untold_actor(auth.uid())
     and public.user_board_access_for(new.board_id, x.account) is not null;
  if v_told is null then
    return null;
  end if;

  delete from public.notifications n using public.events e
   where e.id = n.event_id and e.card_id = new.id and e.kind = 'waiting'
     and n.seen_at is null and n.account_id = any (v_told);
  perform public.notify((
    select jsonb_agg(jsonb_build_object(
      'user_id', t, 'kind', 'waiting', 'card_id', new.id, 'board_id', new.board_id,
      'actor_id', auth.uid(),
      'body', nullif(left(coalesce(v_asked, new.status_line), 200), '')))
    from unnest(v_told) t));
  return null;
end $$;
revoke all on function public.notify_waiting() from public, anon, authenticated;

create trigger cards_notify_waiting after update on public.cards
  for each row when (old.needs_you is distinct from new.needs_you
                     or old.questions is distinct from new.questions)
  execute function public.notify_waiting();

-- The open cards that wait for the caller, by the same rule as the notice:
-- they are on the card, or their agent was the last to ask.
create function public.my_waiting_cards()
returns jsonb
language sql
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(x.card order by x.updated_at desc), '[]'::jsonb)
  from (
    select c.updated_at, jsonb_build_object(
      'id', c.id, 'number', c.number, 'title', c.title, 'priority', c.priority,
      'status_line', c.status_line, 'questions', c.questions,
      'board_id', b.id, 'board_name', b.name,
      'can_edit', public.user_board_access(b.id) = 'edit') as card
    from public.cards c
    join public.boards b on b.id = c.board_id and b.retired_at is null
    where c.needs_you and c.resolved_at is null
      and (exists (select 1 from public.card_assignees a
                     join public.team_members tm on tm.team_id = a.team_id
                    where a.card_id = c.id and tm.user_id = auth.uid())
        or (select t.account_id from public.events e
              left join public.teams t on t.id = e.actor_id
             where e.card_id = c.id and e.audience = 'board'
               and (e.kind = 'asked' or (e.kind = 'status_set' and e.detail->>'needs_you' = 'true'))
             order by e.id desc limit 1) = auth.uid())
    order by c.updated_at desc
    limit 30) x
$$;
revoke all on function public.my_waiting_cards() from public, anon;
grant execute on function public.my_waiting_cards() to authenticated, service_role;
