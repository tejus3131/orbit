-- 0188: most of the database's time was only called "other" in the hourly
-- numbers (0173), because it reads no table of ours. Say whose work it is:
-- Supabase's own services, the setup of each request, or somebody at the
-- console. The text of a query still stays here.
create or replace function public.slow_queries()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(q) order by q.total_ms desc), '[]'::jsonb) from (
      select coalesce(
               substring(s.query from '"?public"?\."?(\w+)"?'),
               case
                 when s.query ~ 'set_config\(' then '(setup of each request)'
                 when s.query ~ '"?realtime"?\.' then '(live updates)'
                 when r.rolname = 'supabase_auth_admin' then '(sign-in service)'
                 when r.rolname = 'supabase_storage_admin' or s.query ~ '\mstorage\.' then '(file storage)'
                 when s.query ~ '\mcron\.' then '(scheduled jobs)'
                 when r.rolname = 'authenticator' then '(API service)'
                 when r.rolname = 'supabase_admin' then '(Supabase itself)'
                 when r.rolname = 'postgres' then '(console and migrations)'
                 else 'other'
               end) as target,
             sum(s.calls)::bigint as calls,
             round(sum(s.total_exec_time))::bigint as total_ms,
             round((sum(s.total_exec_time) / greatest(sum(s.calls), 1))::numeric, 1) as mean_ms,
             round(max(s.max_exec_time))::bigint as max_ms
        from pg_stat_statements s
        left join pg_roles r on r.oid = s.userid
       where s.dbid = (select oid from pg_database where datname = current_database())
       group by 1 order by 3 desc limit 25) q);
exception when others then
  -- Not every database has the extension, or lets us read it.
  return '[]'::jsonb;
end;
$$;
