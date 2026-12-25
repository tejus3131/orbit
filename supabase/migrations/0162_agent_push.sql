-- 0162: what an agent does reaches the phone too.
--
-- A person's write goes through the app, which pushes the rows it gets back.
-- An agent's goes through the MCP function, which has no push key. So its loud
-- notices wait here until the app, which every agent call passes through,
-- takes them.
create table public.agent_pushes (
  notification_id uuid primary key references public.notifications (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.agent_pushes enable row level security;
revoke all on public.agent_pushes from public, anon, authenticated;
grant select, insert, delete on public.agent_pushes to service_role;

create function public.queue_agent_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.agent_pushes (notification_id)
  select new.id from public.events e
   where e.id = new.event_id and e.agent and e.kind <> 'chat'
     and exists (select 1 from public.push_subscriptions s where s.user_id = new.account_id);
  return null;
end $$;
revoke all on function public.queue_agent_push() from public, anon, authenticated;
create trigger notifications_queue_agent_push after insert on public.notifications
  for each row execute function public.queue_agent_push();

-- Each notice is handed out once. One that waited too long, or was read
-- meanwhile, is dropped: a late buzz is worse than none.
create function public.take_agent_pushes()
returns jsonb
language sql
set search_path = public
as $$
  with taken as (
    delete from public.agent_pushes p
     where p.notification_id in (
       select notification_id from public.agent_pushes for update skip locked limit 100)
    returning p.notification_id, p.created_at)
  select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', n.account_id, 'kind', e.kind, 'card_id', e.card_id, 'board_id', e.board_id,
      'actor_id', actor.account_id, 'subject_id', about.account_id,
      'subject_team_id', case when about.kind <> 'person' then about.id end,
      'href', e.detail->>'href', 'body', e.detail->>'body')), '[]'::jsonb)
    from taken t
    join public.notifications n on n.id = t.notification_id and n.seen_at is null
    join public.events e on e.id = n.event_id
    left join public.teams actor on actor.id = e.actor_id
    left join public.teams about on about.id = e.subject
   where t.created_at > now() - interval '10 minutes'
$$;
revoke all on function public.take_agent_pushes() from public, anon, authenticated;
grant execute on function public.take_agent_pushes() to service_role;
