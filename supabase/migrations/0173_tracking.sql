-- What the database can say about itself, for the dashboards
-- (docs/runbooks/observability.md). Counts, sizes, timings and ids: nothing a
-- person wrote and no names.

-- The app an agent runs in. It says so once, when it connects, and every later
-- call needs it.
alter table public.api_tokens
  add column client_name text,
  add column client_version text;

create table public.system_snapshots (
  kind     text primary key,
  taken_at timestamptz not null
);
alter table public.system_snapshots enable row level security;
revoke all on public.system_snapshots from public, anon, authenticated;

-- True for one caller per period, however many ask at once.
create function public.snapshot_due(p_kind text, p_every interval)
returns boolean
language sql
security definer
set search_path = public
as $$
  with mine as (
    insert into public.system_snapshots as s (kind, taken_at) values (p_kind, now())
    on conflict (kind) do update set taken_at = now() where s.taken_at <= now() - p_every
    returning 1)
  select exists (select 1 from mine)
$$;
revoke all on function public.snapshot_due(text, interval) from public, anon, authenticated;

-- The queries that cost the most, by the table or function they read. The text
-- itself stays here.
create function public.slow_queries()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(q) order by q.total_ms desc), '[]'::jsonb) from (
      select coalesce(substring(s.query from '"?public"?\."?(\w+)"?'), 'other') as target,
             sum(s.calls)::bigint as calls,
             round(sum(s.total_exec_time))::bigint as total_ms,
             round((sum(s.total_exec_time) / greatest(sum(s.calls), 1))::numeric, 1) as mean_ms,
             round(max(s.max_exec_time))::bigint as max_ms
        from pg_stat_statements s
       where s.dbid = (select oid from pg_database where datname = current_database())
       group by 1 order by 3 desc limit 15) q);
exception when others then
  -- Not every database has the extension, or lets us read it.
  return '[]'::jsonb;
end;
$$;
revoke all on function public.slow_queries() from public, anon, authenticated;

create function public.take_system_snapshot()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day timestamptz := now() - interval '24 hours';
  v_result jsonb;
begin
  if not public.snapshot_due('system', interval '55 minutes') then
    return null;
  end if;
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'accounts', (select count(*) from public.accounts),
      'accounts_leaving', (select count(*) from public.account_deletions),
      'workspaces', (select count(*) from public.workspaces),
      'boards', (select count(*) from public.boards where retired_at is null),
      'cards_open', (select count(*) from public.cards where resolved_at is null),
      'cards_resolved', (select count(*) from public.cards where resolved_at is not null),
      'cards_waiting', (select count(*) from public.cards where needs_you),
      'chat_messages', (select count(*) from public.messages where card_id is null and deleted_at is null),
      'comments', (select count(*) from public.messages where card_id is not null and deleted_at is null),
      'connections', (select count(*) from public.api_tokens),
      'push_devices', (select count(*) from public.push_subscriptions),
      'invites_pending', (select count(*) from public.workspace_invites where status = 'pending' and expires_at > now()),
      'notifications_unseen', (select count(*) from public.notifications where seen_at is null),
      'pushes_waiting', (select count(*) from public.agent_pushes)),
    'last_24h', jsonb_build_object(
      'accounts_new', (select count(*) from public.accounts where created_at > v_day),
      'people_active', (select count(distinct actor_id) from public.events where created_at > v_day and not agent),
      'connections_active', (select count(*) from public.api_tokens where last_used_at > v_day),
      'workspaces_active', (select count(distinct workspace_id) from public.events where created_at > v_day),
      'changes_people', (select count(*) from public.events where created_at > v_day and not agent),
      'changes_agents', (select count(*) from public.events where created_at > v_day and agent),
      'changes_by_kind', (select coalesce(jsonb_object_agg(e.kind, e.n), '{}'::jsonb)
                            from (select kind, count(*) as n from public.events
                                   where created_at > v_day group by kind) e)),
    'database', (select jsonb_build_object(
      'size_bytes', pg_database_size(d.datname),
      'connections', d.numbackends,
      'cache_hit_percent', round(100.0 * d.blks_hit / greatest(d.blks_hit + d.blks_read, 1), 2),
      'rollbacks', d.xact_rollback,
      'deadlocks', d.deadlocks) from pg_stat_database d where d.datname = current_database()),
    'tables', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (
      select relname as name, pg_total_relation_size(relid) as size_bytes, n_live_tup as live_rows
        from pg_stat_user_tables where schemaname = 'public'
       order by 2 desc limit 15) t),
    'jobs', (select coalesce(jsonb_agg(to_jsonb(j)), '[]'::jsonb) from (
      select c.jobname as name, c.active,
             count(r.runid) as runs,
             count(r.runid) filter (where r.status = 'failed') as failed,
             round(extract(epoch from now() - max(r.start_time)) / 60) as minutes_since_last,
             round((1000 * avg(extract(epoch from r.end_time - r.start_time)))::numeric, 1) as mean_ms
        from cron.job c
        left join cron.job_run_details r on r.jobid = c.jobid and r.start_time > v_day
       group by c.jobname, c.active) j),
    'queries', public.slow_queries(),
    'workspaces', case when public.snapshot_due('workspaces', interval '23 hours') then (
      select coalesce(jsonb_agg(to_jsonb(w)), '[]'::jsonb) from (
        -- Without its id: most workspaces are one person, and a year of their
        -- activity may only be kept with their consent (ADR-0038).
        select round(extract(epoch from now() - ws.created_at) / 86400) as age_days,
               (select count(*) from public.teams t where t.workspace_id = ws.id and t.kind = 'person'
                   and exists (select 1 from public.team_members m where m.team_id = t.id)) as people,
               (select count(*) from public.boards b where b.workspace_id = ws.id and b.retired_at is null) as boards,
               (select count(*) from public.cards c join public.boards b on b.id = c.board_id
                 where b.workspace_id = ws.id and c.resolved_at is null) as cards_open,
               (select count(*) from public.events e where e.workspace_id = ws.id
                   and e.created_at > v_day and not e.agent) as changes_people,
               (select count(*) from public.events e where e.workspace_id = ws.id
                   and e.created_at > v_day and e.agent) as changes_agents,
               (select count(distinct e.actor_id) from public.events e where e.workspace_id = ws.id
                   and e.created_at > v_day) as people_active
          from public.workspaces ws
         order by ws.created_at limit 500) w) else '[]'::jsonb end
  ) into v_result;
  return v_result;
end;
$$;
revoke all on function public.take_system_snapshot() from public, anon, authenticated;
grant execute on function public.take_system_snapshot() to service_role;
