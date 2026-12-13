-- 0143: events cover workspace things, and a notification points at the
-- event that caused it (ADR-0031 point 6).
--
-- expand-contract: the notification columns that copied the event (kind,
-- card_id, board_id, actor_id, subject_id, subject_team_id, body, href,
-- agent) are dropped after every row has been given an event, and
-- user_id is renamed to account_id. No dual write: breaking changes are
-- allowed before the release.

-- ---------------------------------------------------------------------
-- Events: not only a board's. `audience` says who may read one:
--   board      the board's history (everything there was before)
--   workspace  something about the workspace, for its members
--   inbox      only the people it notified
-- ---------------------------------------------------------------------

alter table public.events
  alter column board_id drop not null,
  add column subject uuid references public.teams(id) on delete set null,
  add column audience text not null default 'board'
    check (audience in ('board', 'workspace', 'inbox')),
  add constraint events_board_audience check (audience <> 'board' or board_id is not null);

create index events_workspace_idx on public.events (workspace_id, id);

alter table public.notifications
  add column event_id bigint references public.events(id) on delete cascade;

-- ---------------------------------------------------------------------
-- Backfill: one event per distinct thing the inbox says.
-- ---------------------------------------------------------------------

do $$
declare
  g       record;
  v_event bigint;
  v_ws    uuid;
begin
  for g in
    select n.kind, n.card_id, n.board_id, n.actor_id, n.subject_id, n.subject_team_id,
           n.body, n.href, n.agent, n.created_at,
           array_agg(n.id) as ids, (array_agg(n.user_id))[1] as account
      from public.notifications n
     group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
     order by n.created_at
  loop
    -- Board-less rows did not record a workspace: take it from the
    -- team, the invite link, or one the two people share.
    v_ws := coalesce(
      (select b.workspace_id from public.boards b where b.id = g.board_id),
      (select t.workspace_id from public.teams t where t.id = g.subject_team_id),
      (select i.workspace_id from public.workspace_invites i
        where g.kind = 'invite' and g.href = '/invite/' || i.token),
      (select mine.workspace_id
         from public.teams mine
         join public.teams theirs
           on theirs.workspace_id = mine.workspace_id and theirs.kind = 'person'
        where mine.kind = 'person' and mine.account_id = g.account
          and theirs.account_id = g.actor_id
        order by mine.created_at limit 1));
    insert into public.events (
      workspace_id, board_id, card_id, actor_id, subject, kind,
      entity_type, entity_id, detail, agent, created_at, audience)
    values (
      v_ws, g.board_id, g.card_id, public.person_of(v_ws, g.actor_id),
      coalesce(g.subject_team_id, public.person_of(v_ws, g.subject_id)), g.kind,
      case when g.card_id is not null then 'card'
           when g.board_id is not null then 'board' else 'workspace' end,
      coalesce(g.card_id, g.board_id, v_ws, '00000000-0000-0000-0000-000000000000'),
      jsonb_strip_nulls(jsonb_build_object('body', g.body, 'href', g.href)),
      g.agent, g.created_at,
      case when g.kind in ('role_changed', 'team_added', 'team_removed', 'workspace_purged')
             and v_ws is not null then 'workspace' else 'inbox' end)
    returning id into v_event;
    update public.notifications set event_id = v_event where id = any (g.ids);
  end loop;
end $$;

drop policy notifications_select_scoped on public.notifications;
drop policy notifications_update_own on public.notifications;
drop trigger notifications_agent on public.notifications;
drop index public.notifications_card_idx;
drop index public.notifications_request_idx;
drop index public.notifications_user_idx;

alter table public.notifications
  alter column event_id set not null,
  drop column kind,
  drop column card_id,
  drop column board_id,
  drop column actor_id,
  drop column subject_id,
  drop column subject_team_id,
  drop column body,
  drop column href,
  drop column agent;
alter table public.notifications rename column user_id to account_id;
alter table public.notifications
  rename constraint notifications_user_id_fkey to notifications_account_id_fkey;

create index notifications_account_idx on public.notifications (account_id, created_at desc);
create index notifications_event_idx on public.notifications (event_id);

alter table public.events add constraint events_notice_kind check (
  audience = 'board' or kind in (
    'mention', 'assignment', 'comment', 'chat', 'invite',
    'access_request', 'access_provided', 'access_denied', 'access_granted', 'access_revoked',
    'role_changed', 'team_added', 'team_removed', 'workspace_purged',
    'member_joined', 'member_left'));

-- ---------------------------------------------------------------------
-- Who may read what.
-- ---------------------------------------------------------------------

create function public.i_was_told(p_event_id bigint)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.notifications n
    where n.event_id = p_event_id and n.account_id = auth.uid()
  )
$$;
revoke all on function public.i_was_told(bigint) from public, anon;
grant execute on function public.i_was_told(bigint) to authenticated, service_role;

drop policy events_select on public.events;
drop policy events_insert on public.events;

create policy events_select on public.events
  for select to authenticated using (
    case audience
      when 'board' then public.user_board_access(board_id) is not null
      else
        -- Losing a board hides what was said about it; being told you
        -- lost it stays readable.
        (board_id is null
          or public.user_board_access(board_id) is not null
          or kind in ('access_revoked', 'access_denied'))
        and (
          (audience = 'workspace' and public.user_workspace_role(workspace_id) is not null)
          or public.i_was_told(id))
    end
  );
-- Clients write board history only. Everything else comes from the
-- database functions.
create policy events_insert on public.events
  for insert with check (
    audience = 'board' and subject is null and public.user_board_access(board_id) is not null
  );

create policy notifications_select_scoped on public.notifications
  for select using (
    account_id = auth.uid()
    and exists (select 1 from public.events e where e.id = notifications.event_id)
  );
create policy notifications_update_own on public.notifications
  for update using (account_id = auth.uid());

-- ---------------------------------------------------------------------
-- The one writer. Takes the rows the callers already describe; rows that
-- say the same thing share one event.
-- ---------------------------------------------------------------------

create function public.notify(p_rows jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g         record;
  v_event   bigint;
  v_ws      uuid;
  v_kind_ws boolean;
begin
  for g in
    select r->>'kind' as kind,
           (r->>'card_id')::uuid as card_id,
           (r->>'board_id')::uuid as board_id,
           (r->>'actor_id')::uuid as actor_id,
           (r->>'subject_id')::uuid as subject_id,
           (r->>'subject_team_id')::uuid as subject_team_id,
           (r->>'workspace_id')::uuid as workspace_id,
           r->>'body' as body,
           r->>'href' as href,
           array_agg((r->>'user_id')::uuid) as accounts,
           -- Seeds and tests name their rows; everyone else gets an id.
           array_agg(coalesce((r->>'id')::uuid, gen_random_uuid())) as ids
      from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r
     where r->>'user_id' is not null
     group by 1, 2, 3, 4, 5, 6, 7, 8, 9
  loop
    v_ws := coalesce(
      g.workspace_id,
      (select b.workspace_id from public.boards b where b.id = g.board_id),
      (select t.workspace_id from public.teams t where t.id = g.subject_team_id));
    v_kind_ws := g.kind in ('role_changed', 'team_added', 'team_removed', 'workspace_purged');
    insert into public.events (
      workspace_id, board_id, card_id, actor_id, subject, kind,
      entity_type, entity_id, detail, audience)
    values (
      v_ws, g.board_id, g.card_id, public.person_of(v_ws, g.actor_id),
      coalesce(g.subject_team_id, public.person_of(v_ws, g.subject_id)), g.kind,
      case when g.card_id is not null then 'card'
           when g.board_id is not null then 'board' else 'workspace' end,
      coalesce(g.card_id, g.board_id, v_ws, '00000000-0000-0000-0000-000000000000'),
      jsonb_strip_nulls(jsonb_build_object(
        'body', g.body,
        'href', g.href,
        'member', case when v_kind_ws and cardinality(g.accounts) = 1
                       then public.person_of(v_ws, g.accounts[1]) end)),
      case when v_kind_ws and v_ws is not null then 'workspace' else 'inbox' end)
    returning id into v_event;
    insert into public.notifications (id, account_id, event_id)
    select t.id, t.account, v_event from unnest(g.ids, g.accounts) as t(id, account);
  end loop;
end $$;
revoke all on function public.notify(jsonb) from public, anon, authenticated;
grant execute on function public.notify(jsonb) to service_role;

-- Opening a card, or a board, marks what it was about as read.
create function public.mark_notifications_seen(p_card_id uuid default null, p_board_id uuid default null)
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
        and ((p_card_id is not null and e.card_id = p_card_id)
          or (p_card_id is null and e.board_id = p_board_id and e.card_id is null)))
$$;
revoke all on function public.mark_notifications_seen(uuid, uuid) from public, anon;
grant execute on function public.mark_notifications_seen(uuid, uuid) to authenticated, service_role;

-- Someone invited is not a member yet, and the notice still has to name
-- who invited them.
create function public.i_was_invited_by(p_team_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.notifications n
    join public.events e on e.id = n.event_id
    where n.account_id = auth.uid() and e.actor_id = p_team_id and e.kind = 'invite'
  )
$$;
revoke all on function public.i_was_invited_by(uuid) from public, anon;
grant execute on function public.i_was_invited_by(uuid) to authenticated, service_role;

create policy teams_select_inviter on public.teams
  for select to authenticated using (kind = 'person' and public.i_was_invited_by(id));

CREATE OR REPLACE FUNCTION public.mcp_add_team_member(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_team uuid := (p_arg->>'team_id')::uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- As definer, row visibility is stated here (teams_select_members).
  if not exists (select 1 from public.teams t
                 where t.id = v_team and public.user_workspace_role(t.workspace_id) is not null) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_team))
       or not public.mcp_op_ok(p_ws_ops, 'add_team_member', (select t.workspace_id from public.teams t where t.id = v_team)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The write right team_members' policies carry: a workspace
  -- owner/admin, or an admin of this team.
  if coalesce(public.user_workspace_role(
       (select t.workspace_id from public.teams t where t.id = v_team)), '') not in ('owner', 'admin')
     and coalesce(public.user_team_role(v_team), '') <> 'admin' then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners/admins or team admins can add members', jsonb_build_object('entity', 'team'));
  end if;
  -- The update half of the upsert: only a workspace owner/admin changes
  -- the row of someone who is already a team admin.
  if coalesce(public.user_workspace_role(
       (select t.workspace_id from public.teams t where t.id = v_team)), '') not in ('owner', 'admin')
     and exists (select 1 from public.team_members tm
                 where tm.team_id = v_team and tm.user_id = v_user and tm.role <> 'member') then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners/admins can change a team admin', jsonb_build_object('entity', 'team'));
  end if;
  -- The person must belong to the workspace (the app's rule; the RLS
  -- policies only check the CALLER, not the subject).
  if not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = (select t.workspace_id from public.teams t where t.id = v_team)
      and wm.user_id = v_user
  ) then
    perform public.orb_raise('VALIDATION', 'that person is not a workspace member', jsonb_build_object('entity', 'member'));
  end if;
  insert into public.team_members (team_id, user_id, role)
  values (v_team, v_user,
          case when p_arg->>'role' = 'admin' then 'admin' else 'member' end)
  on conflict (team_id, user_id) do update set role = excluded.role;
  -- The person learns they're on the team: the row is board-less and
  -- addressed to them, so it rides this function, not the policy.
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      values (v_user, 'team_added', p_user_id, v_team)
    ) as x(user_id, kind, actor_id, subject_team_id)));
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('team_id', v_team, 'user_id', v_user,
                               'role', case when p_arg->>'role' = 'admin' then 'admin' else 'member' end),
    -- The row this op just inserted (web push fan-out; the edge
    -- function only serialises "data", so agents never see this).
    'notifications', jsonb_build_array(jsonb_build_object(
      'user_id', v_user, 'kind', 'team_added', 'card_id', null, 'board_id', null,
      'actor_id', p_user_id, 'subject_id', null, 'subject_team_id', v_team, 'body', null)));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_remove_team_member(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_team uuid := (p_arg->>'team_id')::uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.teams t where t.id = v_team))
       or not public.mcp_op_ok(p_ws_ops, 'remove_team_member', (select t.workspace_id from public.teams t where t.id = v_team)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- As definer, the delete policy is stated here: a workspace
  -- owner/admin removes anyone, a team admin removes a plain member.
  -- Anything else reads as not found, as the policy made it.
  if not exists (
    select 1 from public.team_members tm
    join public.teams t on t.id = tm.team_id
    where tm.team_id = v_team and tm.user_id = v_user
      and (coalesce(public.user_workspace_role(t.workspace_id), '') in ('owner', 'admin')
           or (coalesce(public.user_team_role(v_team), '') = 'admin' and tm.role = 'member'))
  ) then
    perform public.orb_raise('NOT_FOUND', 'member not found or no access', jsonb_build_object('entity', 'member'));
  end if;
  delete from public.team_members
  where team_id = v_team and user_id = v_user;
  if not found then perform public.orb_raise('NOT_FOUND', 'member not found or no access', jsonb_build_object('entity', 'member')); end if;
  -- The person learns they're off the team: the row is board-less and
  -- addressed to them, so it rides this function, not the policy.
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      values (v_user, 'team_removed', p_user_id, v_team)
    ) as x(user_id, kind, actor_id, subject_team_id)));
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('team_id', v_team, 'user_id', v_user, 'removed', true),
    'notifications', jsonb_build_array(jsonb_build_object(
      'user_id', v_user, 'kind', 'team_removed', 'card_id', null, 'board_id', null,
      'actor_id', p_user_id, 'subject_id', null, 'subject_team_id', v_team, 'body', null)));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_resolve_access_request(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_dismissed jsonb;
  v_askers uuid[];
  v_pairs jsonb;
  v_subject uuid;
  v_team uuid;
  v_push jsonb := '[]'::jsonb;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  -- As definer, row visibility is stated here (boards_select_member).
  if not exists (select 1 from public.boards b
                 where b.id = v_board_id
                   and (
                     (b.created_by = public.person_of(b.workspace_id, auth.uid())
                      and public.user_workspace_role(b.workspace_id) is not null)
                     or public.user_board_access(b.id) is not null
                   )) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'resolve_access_request', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if not public.user_is_workspace_admin_of_board(v_board_id) then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners and admins can resolve access requests', jsonb_build_object('entity', 'workspace'));
  end if;
  v_subject := case when p_arg ? 'user_id' then (p_arg->>'user_id')::uuid end;
  v_team := case when p_arg ? 'team_id' then (p_arg->>'team_id')::uuid end;
  -- A team subject must live in the board's workspace (the same rule
  -- set_board_team_access states).
  if v_team is not null and not exists (
    select 1 from public.teams t
    where t.id = v_team
      and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id)
  ) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  -- Guarded SECURITY DEFINER helper dismisses the pending requests
  -- (cross-user notification writes) and reports the askers + the
  -- (asker, card) pairs.
  v_dismissed := public.mcp_dismiss_access_requests(v_board_id, v_subject, v_team);
  v_askers := coalesce((
    select array_agg(a::uuid)
    from jsonb_array_elements_text(v_dismissed->'askers') as a
  ), '{}'::uuid[]);
  v_pairs := coalesce(v_dismissed->'pairs', '[]'::jsonb);
  if p_arg->>'grant' = 'true' then
    if v_subject is not null then
      insert into public.board_access (board_id, team_id, access)
      select v_board_id, public.person_of(b.workspace_id, v_subject), 'edit'
      from public.boards b
      join public.workspace_members wm
        on wm.workspace_id = b.workspace_id and wm.user_id = v_subject
      where b.id = v_board_id
      on conflict (board_id, team_id) do nothing;
      perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      values (v_subject, 'access_granted', v_board_id, p_user_id, null)
    ) as x(user_id, kind, board_id, actor_id, subject_id)));
      -- The withheld mention, delivered at last: per (asker, card) the
      -- request was made on, credited to whoever mentioned them.
      perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select v_subject, 'mention', (p->>'card_id')::uuid, v_board_id, (p->>'actor_id')::uuid
      from jsonb_array_elements(v_pairs) as p
    ) as x(user_id, kind, card_id, board_id, actor_id)));
    else
      insert into public.board_access (board_id, team_id, access)
      values (v_board_id, v_team, 'edit')
      on conflict (board_id, team_id) do nothing;
      perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select tm.user_id, 'access_granted', v_board_id, p_user_id, v_team
      from public.team_members tm where tm.team_id = v_team
    ) as x(user_id, kind, board_id, actor_id, subject_team_id)));
      -- Every member gets the withheld team mention, per (asker, card).
      perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select tm.user_id, 'mention', (p->>'card_id')::uuid, v_board_id, (p->>'actor_id')::uuid
      from public.team_members tm
      cross join jsonb_array_elements(v_pairs) as p
      where tm.team_id = v_team
    ) as x(user_id, kind, card_id, board_id, actor_id)));
    end if;
  end if;
  -- Every asker learns the outcome — with the card THEIR request was
  -- made on (the app's pending.find(actor) — any of their cards); a
  -- DENY carries no card, exactly like the app's writer.
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select a,
         case when p_arg->>'grant' = 'true' then 'access_provided' else 'access_denied' end,
         case when p_arg->>'grant' = 'true' then
           (select (p->>'card_id')::uuid
            from jsonb_array_elements(v_pairs) as p
            where (p->>'actor_id')::uuid = a
            limit 1)
         end,
         v_board_id, p_user_id, v_subject, v_team
  from unnest(v_askers) as a
    ) as x(user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id)));
  -- The inserted rows, as descriptors for the web push fan-out — built
  -- from the same sources that fed the inserts, never re-queried.
  select coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', v_subject, 'kind', 'access_granted', 'card_id', null,
                    'board_id', v_board_id, 'actor_id', p_user_id,
                    'subject_id', null, 'subject_team_id', null, 'body', null))
           where p_arg->>'grant' = 'true' and v_subject is not null
         ), '[]'::jsonb)
       || coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', v_subject, 'kind', 'mention', 'card_id', (p->>'card_id')::uuid,
                    'board_id', v_board_id, 'actor_id', (p->>'actor_id')::uuid,
                    'subject_id', null, 'subject_team_id', null, 'body', null)
                  order by p->>'actor_id', p->>'card_id')
           from jsonb_array_elements(v_pairs) as p
           where p_arg->>'grant' = 'true' and v_subject is not null
         ), '[]'::jsonb)
       || coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', tm.user_id, 'kind', 'access_granted', 'card_id', null,
                    'board_id', v_board_id, 'actor_id', p_user_id,
                    'subject_id', null, 'subject_team_id', v_team, 'body', null)
                  order by tm.user_id)
           from public.team_members tm
           where tm.team_id = v_team and p_arg->>'grant' = 'true'
         ), '[]'::jsonb)
       || coalesce((
           select jsonb_agg(jsonb_build_object(
                    'user_id', tm.user_id, 'kind', 'mention', 'card_id', (p->>'card_id')::uuid,
                    'board_id', v_board_id, 'actor_id', (p->>'actor_id')::uuid,
                    'subject_id', null, 'subject_team_id', null, 'body', null)
                  order by tm.user_id, p->>'actor_id', p->>'card_id')
           from public.team_members tm
           cross join jsonb_array_elements(v_pairs) as p
           where tm.team_id = v_team and p_arg->>'grant' = 'true'
         ), '[]'::jsonb)
       || coalesce(jsonb_agg(jsonb_build_object(
           'user_id', a,
           'kind', case when p_arg->>'grant' = 'true' then 'access_provided' else 'access_denied' end,
           'card_id', case when p_arg->>'grant' = 'true' then
                      (select (p->>'card_id')::uuid
                       from jsonb_array_elements(v_pairs) as p
                       where (p->>'actor_id')::uuid = a
                       limit 1)
                    end,
           'board_id', v_board_id, 'actor_id', p_user_id,
           'subject_id', v_subject, 'subject_team_id', v_team, 'body', null)
         order by a), '[]'::jsonb)
  into v_push
  from unnest(v_askers) as a;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_board_id, 'granted', (p_arg->>'grant')::boolean, 'user_id', v_subject, 'team_id', v_team, 'askers_notified', coalesce(array_length(v_askers, 1), 0)), 'notifications', v_push);
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_set_board_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board uuid := (p_arg->>'board_id')::uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
  v_access text := p_arg->>'access';
  v_ws uuid;
  v_person uuid;
  v_first_grant boolean := false;
  v_blocked boolean := false;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- As definer, row visibility is stated here (boards_select_member).
  if not exists (select 1 from public.boards b
                 where b.id = v_board
                   and (
                     (b.created_by = public.person_of(b.workspace_id, auth.uid())
                      and public.user_workspace_role(b.workspace_id) is not null)
                     or public.user_board_access(b.id) is not null
                   )) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  v_ws := (select b.workspace_id from public.boards b where b.id = v_board);
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'set_board_access', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_arg ? 'access' and v_access not in ('edit', 'view') then
    perform public.orb_raise('VALIDATION', 'invalid access level', jsonb_build_object('entity', 'board'));
  end if;
  -- The delegation right board_access' policies carry (the same gate
  -- mcp_grant_board_access states): a workspace owner/admin, an editor
  -- on a delegation-enabled board, or a team admin on the board.
  if not (
    public.user_is_workspace_admin_of_board(v_board)
    or (coalesce((select b.access_delegation from public.boards b where b.id = v_board), false)
        and public.user_board_access(v_board) = 'edit')
    or public.user_is_team_admin_on_board(v_board)
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot manage access on this board', jsonb_build_object('entity', 'board'));
  end if;

  v_person := public.person_of(v_ws, v_user);

  if v_access is null then
    -- Clear.
    delete from public.board_access where board_id = v_board and team_id = v_person;
    -- Locked out? Only when no other way in survives the delete.
    v_blocked := public.account_board_access(v_board, v_user) is null
      and exists (select 1 from public.workspace_members wm
                  where wm.workspace_id = v_ws and wm.user_id = v_user);
    if v_blocked then
      -- The note reaches the recipient AFTER their access is gone, so
      -- it rides this function, not the insert policy.
      perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      values (v_user, 'access_revoked', v_board, p_user_id)
    ) as x(user_id, kind, board_id, actor_id)));
      return jsonb_build_object(
        'ok', true,
        'data', jsonb_build_object('board_id', v_board, 'user_id', v_user, 'access', null),
        'notifications', jsonb_build_array(jsonb_build_object(
          'user_id', v_user, 'kind', 'access_revoked', 'card_id', null,
          'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
          'subject_team_id', null, 'body', null)));
    end if;
    return jsonb_build_object(
      'ok', true,
      'data', jsonb_build_object('board_id', v_board, 'user_id', v_user, 'access', null),
      'notifications', '[]'::jsonb);
  end if;

  -- Grant: first access? People whose role already implies the board
  -- (board owner, workspace owner/admin) never need the note; the
  -- previous state is read BEFORE the write, like the old writer.
  if not exists (select 1 from public.workspace_members wm
                 where wm.workspace_id = v_ws and wm.user_id = v_user) then
    perform public.orb_raise('NOT_FOUND', 'that person is not a member', jsonb_build_object('entity', 'member'));
  end if;
  select (not exists (select 1 from public.board_access ba
                      where ba.board_id = v_board and ba.team_id = v_person)
          and v_person is distinct from (select b.created_by from public.boards b where b.id = v_board)
          and not exists (select 1 from public.workspace_members wm
                          where wm.workspace_id = v_ws and wm.user_id = v_user
                            and wm.role in ('owner', 'admin')))
    into v_first_grant;
  insert into public.board_access (board_id, team_id, access)
  values (v_board, v_person, v_access)
  on conflict (board_id, team_id) do update set access = excluded.access;
  if v_first_grant then
    perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      values (v_user, 'access_granted', v_board, p_user_id)
    ) as x(user_id, kind, board_id, actor_id)));
    return jsonb_build_object(
      'ok', true,
      'data', jsonb_build_object('board_id', v_board, 'user_id', v_user, 'access', v_access),
      'notifications', jsonb_build_array(jsonb_build_object(
        'user_id', v_user, 'kind', 'access_granted', 'card_id', null,
        'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
        'subject_team_id', null, 'body', null)));
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('board_id', v_board, 'user_id', v_user, 'access', v_access),
    'notifications', '[]'::jsonb);

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_set_board_team_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board uuid := (p_arg->>'board_id')::uuid;
  v_team  uuid := (p_arg->>'team_id')::uuid;
  v_access text := case when p_arg->>'access' in ('edit', 'view') then p_arg->>'access' end;
  v_push jsonb := '[]'::jsonb;
  v_gaining uuid[];
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- As definer, row visibility is stated here (boards_select_member).
  if not exists (select 1 from public.boards b
                 where b.id = v_board
                   and (
                     (b.created_by = public.person_of(b.workspace_id, auth.uid())
                      and public.user_workspace_role(b.workspace_id) is not null)
                     or public.user_board_access(b.id) is not null
                   )) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- The team must live in the board's workspace (the app's upsert
  -- relied on the FK; the op says it instead).
  if not exists (
    select 1 from public.teams t
    where t.id = v_team
      and t.kind <> 'person'
      and public.user_workspace_role(t.workspace_id) is not null
      and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board)
  ) then
    perform public.orb_raise('NOT_FOUND', 'team not found or no access', jsonb_build_object('entity', 'team'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board))
       or not public.mcp_op_ok(p_ws_ops, 'set_board_team_access', (select b.workspace_id from public.boards b where b.id = v_board)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The delegation right board_team_access' policies carry: a
  -- workspace owner/admin, or a team admin with edit on the board.
  if not (
    coalesce(public.user_workspace_role(
      (select b.workspace_id from public.boards b where b.id = v_board)), '') in ('owner', 'admin')
    or (coalesce(public.user_team_role(v_team), '') = 'admin'
        and public.user_board_access(v_board) = 'edit')
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot manage team access on this board', jsonb_build_object('entity', 'board'));
  end if;
  if v_access is null then
    delete from public.board_access
    where board_id = v_board and team_id = v_team;
    -- Whoever has no way in once the row is gone is told. The notes
    -- reach them after their access ended, so they ride this function.
    select coalesce(array_agg(tm.user_id order by tm.user_id), '{}'::uuid[]) into v_gaining
    from public.team_members tm
    where tm.team_id = v_team
      and public.account_board_access(v_board, tm.user_id) is null;
    perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select u, 'access_revoked', v_board, p_user_id from unnest(v_gaining) as u
    ) as x(user_id, kind, board_id, actor_id)));
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', u, 'kind', 'access_revoked', 'card_id', null,
      'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
      'subject_team_id', null, 'body', null) order by u), '[]'::jsonb) into v_push
    from unnest(v_gaining) as u;
    return jsonb_build_object(
      'ok', true,
      'data', jsonb_build_object('board_id', v_board, 'team_id', v_team, 'access', null),
      'notifications', v_push);
  end if;
  -- Who gains by it, read before the row lands (a re-grant tells nobody).
  select coalesce(array_agg(tm.user_id), '{}'::uuid[]) into v_gaining
  from public.team_members tm
  where tm.team_id = v_team
    and public.account_board_access(v_board, tm.user_id) is null;
  insert into public.board_access (board_id, team_id, access)
  values (v_board, v_team, v_access)
  on conflict (board_id, team_id) do update set access = excluded.access;
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select u, 'access_granted', v_board, p_user_id
  from unnest(v_gaining) as u
    ) as x(user_id, kind, board_id, actor_id)));
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', u, 'kind', 'access_granted', 'card_id', null,
    'board_id', v_board, 'actor_id', p_user_id, 'subject_id', null,
    'subject_team_id', null, 'body', null) order by u), '[]'::jsonb) into v_push
  from unnest(v_gaining) as u;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('board_id', v_board, 'team_id', v_team, 'access', v_access),
    'notifications', v_push);

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_update_member_role(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ws uuid;
  v_user uuid := (p_arg->>'user_id')::uuid;
  v_role text := p_arg->>'role';
  v_target_role text;
  v_other_owner uuid;
begin
  -- The per-op contract (ADR-5): the caller's RLS context, the acting
  -- user pinned to the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'update_member_role', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if v_role not in ('owner', 'admin', 'member') then
    perform public.orb_raise('VALIDATION', 'invalid role', jsonb_build_object('entity', 'member'));
  end if;
  if v_user = p_user_id then
    perform public.orb_raise('VALIDATION', 'you cannot change your own role', jsonb_build_object('entity', 'member'));
  end if;
  if coalesce(public.user_workspace_role(v_ws), '') not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'only owners and admins can change roles', jsonb_build_object('entity', 'workspace'));
  end if;
  select role into v_target_role
  from public.workspace_members
  where workspace_id = v_ws and user_id = v_user;
  if v_target_role is null then
    perform public.orb_raise('NOT_FOUND', 'that person is not a member', jsonb_build_object('entity', 'member'));
  end if;
  -- The owner tier is owner-managed: only an owner grants, changes or
  -- takes away 'owner' — any owner, including for other owners.
  if (v_role = 'owner' or v_target_role = 'owner')
     and public.user_workspace_role(v_ws) is distinct from 'owner' then
    perform public.orb_raise('FORBIDDEN', 'only an owner can change owner access', jsonb_build_object('entity', 'member'));
  end if;
  -- Demoting an owner may not leave the workspace ownerless.
  if v_target_role = 'owner' and v_role <> 'owner' then
    select user_id into v_other_owner
    from public.workspace_members
    where workspace_id = v_ws and role = 'owner' and user_id <> v_user
    limit 1;
    if v_other_owner is null then
      perform public.orb_raise('PRECONDITION',
        'the workspace needs at least one owner — promote someone else first',
        jsonb_build_object('entity', 'workspace'));
    end if;
  end if;
  perform public.set_workspace_role(v_ws, v_user, v_role);
  -- Promoted to owner/admin: their personal overrides in this
  -- workspace go, so the role speaks for itself.
  if v_role in ('owner', 'admin') then
    delete from public.board_access
    where team_id = public.person_of(v_ws, v_user);
  end if;
  -- The person learns their new role wherever they are: the row is
  -- board-less and addressed to them, so it rides this function.
  perform public.notify((
    select jsonb_agg(to_jsonb(x) || jsonb_build_object('workspace_id', v_ws))
    from (
      values (v_user, 'role_changed', p_user_id,
          case v_role when 'owner' then 'an owner' when 'admin' then 'an admin' else 'a member' end)
    ) as x(user_id, kind, actor_id, body)));
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('workspace_id', v_ws, 'user_id', v_user, 'role', v_role),
    'notifications', jsonb_build_array(jsonb_build_object(
      'user_id', v_user, 'kind', 'role_changed', 'card_id', null, 'board_id', null,
      'actor_id', p_user_id, 'subject_id', null, 'subject_team_id', null,
      'body', case v_role when 'owner' then 'an owner' when 'admin' then 'an admin' else 'a member' end)));

end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_access_grants(p_board_id uuid, p_user_ids uuid[], p_team_ids uuid[], p_card_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_users uuid[];
  v_teams uuid[];
  v_rows  jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if p_board_id is null or public.user_board_access(p_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- The delegation right board_access' policies carry: a workspace
  -- owner/admin, an editor on a delegation-enabled board, or a team
  -- admin on the board.
  if not (
    public.user_is_workspace_admin_of_board(p_board_id)
    or (coalesce((select b.access_delegation from public.boards b where b.id = p_board_id), false)
        and public.user_board_access(p_board_id) = 'edit')
    or public.user_is_team_admin_on_board(p_board_id)
  ) then
    perform public.orb_raise('FORBIDDEN', 'you cannot grant access on this board', jsonb_build_object('entity', 'board'));
  end if;
  -- The click target belongs to the board the grant is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- Who actually holds a grant row on the board now (the op just
  -- wrote them; a subject whose insert was refused is not here).
  select coalesce(array_agg(u order by u), '{}'::uuid[]) into v_users
  from unnest(coalesce(p_user_ids, '{}'::uuid[])) as u
  where exists (select 1 from public.board_person_grants ba
                where ba.board_id = p_board_id and ba.user_id = u)
    and public.user_board_access_for(p_board_id, u) is not null;
  select coalesce(array_agg(t order by t), '{}'::uuid[]) into v_teams
  from unnest(coalesce(p_team_ids, '{}'::uuid[])) as t
  where exists (select 1 from public.board_team_grants bta
                where bta.board_id = p_board_id and bta.team_id = t);

  -- The rows the grant justifies: per user the withheld mention + the
  -- access note + the granter's confirmation; per team the same for
  -- each member, the note carrying the team.
  select coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', u, 'kind', 'mention', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', null, 'body', left(p_body, 200))
           order by u)
    from unnest(v_users) as u
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', u, 'kind', 'access_granted', 'card_id', null,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', null, 'body', null)
           order by u)
    from unnest(v_users) as u
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', auth.uid(), 'kind', 'access_provided', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', u, 'subject_team_id', null, 'body', null)
           order by u)
    from unnest(v_users) as u
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', tm.user_id, 'kind', 'mention', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', t, 'body', left(p_body, 200))
           order by t, tm.user_id)
    from unnest(v_teams) as t
    join public.team_members tm on tm.team_id = t
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', tm.user_id, 'kind', 'access_granted', 'card_id', null,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', t, 'body', null)
           order by t, tm.user_id)
    from unnest(v_teams) as t
    join public.team_members tm on tm.team_id = t
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', auth.uid(), 'kind', 'access_provided', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', t, 'body', null)
           order by t)
    from unnest(v_teams) as t
  ), '[]'::jsonb)
  into v_rows;

  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select (r->>'user_id')::uuid, r->>'kind',
         case when r->>'kind' = 'mention' then p_card_id
              when r->>'kind' = 'access_provided' then p_card_id
              else null end,
         p_board_id, auth.uid(),
         (r->>'subject_id')::uuid, (r->>'subject_team_id')::uuid,
         -- the excerpt rides only the withheld mention it re-delivers
         case when r->>'kind' = 'mention' then left(p_body, 200) end
  from jsonb_array_elements(v_rows) as r
    ) as x(user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body)));
  return jsonb_build_object(
    'rows', v_rows,
    'granted_users', coalesce(array_length(v_users, 1), 0),
    'granted_teams', coalesce(array_length(v_teams, 1), 0));
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_access_requests(p_board_id uuid, p_user_ids uuid[], p_team_ids uuid[], p_card_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ws    uuid;
  v_users uuid[];
  v_teams uuid[];
  v_rows  jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if p_board_id is null or public.user_board_access(p_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = p_board_id;
  -- The click target belongs to the board the request is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- Subjects that name a person or a team, nothing else — and only
  -- ones the caller can see (the profiles/teams policies restated).
  -- The op validated the same rules under the caller's own RLS; the
  -- writer states them for a direct call.
  select coalesce(array_agg(u order by u), '{}'::uuid[]) into v_users
  from unnest(coalesce(p_user_ids, '{}'::uuid[])) as u
  where exists (select 1 from public.profiles pr where pr.id = u)
    and (
      u = auth.uid()
      or exists (
        select 1 from public.workspace_members me
        join public.workspace_members them
          on them.workspace_id = me.workspace_id
        where me.user_id = auth.uid() and them.user_id = u
      )
    );
  select coalesce(array_agg(t order by t), '{}'::uuid[]) into v_teams
  from unnest(coalesce(p_team_ids, '{}'::uuid[])) as t
  where exists (select 1 from public.teams te where te.id = t)
    and exists (
      select 1 from public.workspace_members me
      where me.user_id = auth.uid()
        and me.workspace_id = (select te2.workspace_id
                                from public.teams te2 where te2.id = t)
    );

  -- The rows the ask justifies, resolved once and inserted from the
  -- same set (never a re-query).
  select coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', wm.user_id, 'kind', 'access_request', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', s.uid, 'subject_team_id', null, 'body', left(p_body, 200))
           order by wm.user_id, s.uid)
    from public.workspace_members wm
    cross join unnest(v_users) as s(uid)
    where wm.workspace_id = v_ws
      and wm.role in ('owner', 'admin')
      and wm.user_id <> auth.uid()
      and not public.access_request_pending(p_board_id, s.uid, null)
  ), '[]'::jsonb)
  || coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', wm.user_id, 'kind', 'access_request', 'card_id', p_card_id,
             'board_id', p_board_id, 'actor_id', auth.uid(),
             'subject_id', null, 'subject_team_id', s.tid, 'body', left(p_body, 200))
           order by wm.user_id, s.tid)
    from public.workspace_members wm
    cross join unnest(v_teams) as s(tid)
    where wm.workspace_id = v_ws
      and wm.role in ('owner', 'admin')
      and wm.user_id <> auth.uid()
      and not public.access_request_pending(p_board_id, null, s.tid)
  ), '[]'::jsonb)
  into v_rows;

  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select (r->>'user_id')::uuid, 'access_request', p_card_id, p_board_id, auth.uid(),
         (r->>'subject_id')::uuid, (r->>'subject_team_id')::uuid, left(p_body, 200)
  from jsonb_array_elements(v_rows) as r
    ) as x(user_id, kind, card_id, board_id, actor_id, subject_id, subject_team_id, body)));
  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_board_message_mentions(p_message_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_body     text;
  v_res      jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select m.board_id, m.body
  into v_board_id, v_body
  from public.board_messages m
  where m.id = p_message_id
    and m.user_id = auth.uid()
    and m.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
  if public.user_board_access(v_board_id) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;

  v_res := public.notify_chat_mentions(auth.uid(), v_board_id, null, v_body, '{}'::uuid[]);

  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select (r->>'user_id')::uuid, r->>'kind', null, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from jsonb_array_elements(coalesce(v_res->'loud', '[]'::jsonb)
                            || coalesce(v_res->'quiet', '[]'::jsonb)) as r
    ) as x(user_id, kind, card_id, board_id, actor_id, body)));

  return jsonb_build_object(
    'loud', v_res->'loud',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_card_description_mentions(p_card_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_body     text;
  v_all      boolean;
  v_targets  uuid[];
  v_rows     jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select c.board_id, c.description
  into v_board_id, v_body
  from public.cards c
  where c.id = p_card_id;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if public.user_board_access(v_board_id) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  v_all := v_body ~* '\]\(all:everyone\)';

  -- The audience (a pure read — WITH is safe on the read side): the
  -- description's mention targets who can see the board, minus the
  -- author, each at their own per-card level.
  with
    direct as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(v_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.teams t on t.id = (m[1])::uuid and t.kind = 'person'
      join public.team_members tm on tm.team_id = t.id
    ),
    teamies as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(v_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.teams t on t.id = (m[1])::uuid and t.kind <> 'person'
      join public.team_members tm on tm.team_id = t.id
    ),
    audience as (
      -- The audience is ONLY the mention targets (an @all alone
      -- addresses nobody here) — minus the author.
      select u.uid,
             exists (select 1 from direct d where d.uid = u.uid) as is_direct,
             exists (select 1 from teamies t where t.uid = u.uid) as is_team
      from (select uid from direct union select uid from teamies) u
      where u.uid is distinct from auth.uid()
    ),
    accessible as (
      -- A mention that lands on someone who cannot see the board must
      -- not notify (the app's filterInaccessible).
      select a.uid, a.is_direct, a.is_team,
             coalesce(public.chat_audience_level(v_board_id, p_card_id, a.uid),
                      'mentions_team') as level
      from audience a
      where public.user_board_access_for(v_board_id, a.uid) is not null
    )
  select coalesce(array_agg(c.uid order by c.uid), '{}'::uuid[])
  into v_targets
  from accessible c
  where c.level <> 'none'
    and (c.is_direct or v_all or (c.is_team and c.level in ('mentions_team', 'all')));

  if array_length(v_targets, 1) is null then
    return '[]'::jsonb;
  end if;

  -- The rows the description justifies.
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select t, 'mention', p_card_id, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from unnest(v_targets) as t
    ) as x(user_id, kind, card_id, board_id, actor_id, body)));

  -- The inserted rows, as descriptors for the web push fan-out.
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
           'board_id', v_board_id, 'actor_id', auth.uid(), 'subject_id', null,
           'subject_team_id', null, 'body', left(coalesce(v_body, ''), 200))
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_targets) as t;
  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_comment_mentions(p_comment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_card_id   uuid;
  v_board_id  uuid;
  v_body      text;
  v_followers uuid[];
  v_res       jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select cm.card_id, c.board_id, cm.body
  into v_card_id, v_board_id, v_body
  from public.card_comments cm
  join public.cards c on c.id = cm.card_id
  where cm.id = p_comment_id
    and cm.user_id = auth.uid()
    and cm.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- The card's followers (creator + assignees) ride the level default.
  select coalesce(array_agg(f.uid), '{}'::uuid[]) into v_followers
  from (
    select public.account_of(c.created_by) as uid from public.cards c where c.id = v_card_id
    union
    select tm.user_id from public.card_assignees a
    join public.team_members tm on tm.team_id = a.team_id
    where a.card_id = v_card_id
  ) f
  where f.uid is not null;

  v_res := public.notify_chat_mentions(auth.uid(), v_board_id, v_card_id, v_body, v_followers);

  -- The rows the comment justifies, from the resolver's own sets.
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select (r->>'user_id')::uuid, r->>'kind', v_card_id, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from jsonb_array_elements(coalesce(v_res->'loud', '[]'::jsonb)
                            || coalesce(v_res->'quiet', '[]'::jsonb)) as r
    ) as x(user_id, kind, card_id, board_id, actor_id, body)));

  return jsonb_build_object(
    'loud', v_res->'loud',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_new_assignees(p_card_id uuid, p_prev uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_added    uuid[];
  v_rows     jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select c.board_id into v_board_id from public.cards c where c.id = p_card_id;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if public.user_board_access(v_board_id) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- Every seat of a newly assigned team: a person's own, or a group's.
  select coalesce(array_agg(distinct tm.user_id), '{}'::uuid[]) into v_added
  from public.card_assignees a
  join public.team_members tm on tm.team_id = a.team_id
  where a.card_id = p_card_id
    and tm.user_id is distinct from auth.uid()
    and not (a.team_id = any (coalesce(p_prev, '{}'::uuid[])))
    -- a note only reaches someone who can see the board
    and public.user_board_access_for(v_board_id, tm.user_id) is not null;
  if array_length(v_added, 1) is null then
    return '[]'::jsonb;
  end if;

  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select t, 'assignment', p_card_id, v_board_id, auth.uid()
  from unnest(v_added) as t
    ) as x(user_id, kind, card_id, board_id, actor_id)));

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'assignment', 'card_id', p_card_id,
           'board_id', v_board_id, 'actor_id', auth.uid(), 'subject_id', null,
           'subject_team_id', null, 'body', null)
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_added) as t;
  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_workspace_invite(p_workspace_id uuid, p_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid;
  v_name text;
  v_token text;
begin
  if auth.uid() is null or p_workspace_id is null or coalesce(p_email, '') = '' then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The same right the invite flow itself holds: workspace owners and
  -- admins invite people.
  if coalesce(public.user_workspace_role(p_workspace_id), '') not in ('owner', 'admin') then
    perform public.orb_raise('NOT_FOUND', 'workspace not found or no access', jsonb_build_object('entity', 'workspace'));
  end if;
  -- Everything from the invite row: the invited account, the
  -- workspace name, and the token's own path (same-origin, so the
  -- stored link can never point anywhere but the app).
  select pr.id into v_user
  from public.profiles pr
  where pr.email = p_email;
  select w.name, i.token into v_name, v_token
  from public.workspaces w
  join public.workspace_invites i on i.workspace_id = w.id
  where w.id = p_workspace_id
    and i.email = p_email
    and i.status = 'pending'
    and (i.expires_at is null or i.expires_at > now());
  if v_user is null or v_token is null then
    return;  -- no account for that email, or no live invite: nothing to say
  end if;
  perform public.notify((
    select jsonb_agg(to_jsonb(x) || jsonb_build_object('workspace_id', p_workspace_id))
    from (
      values (v_user, 'invite', auth.uid(), v_name, '/invite/' || v_token)
    ) as x(user_id, kind, actor_id, body, href)));
end;
$function$;

CREATE OR REPLACE FUNCTION public.purge_workspace_boards(p_workspace_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_boards bigint;
  v_cards   bigint;
begin
  if p_workspace_id is null then perform public.orb_raise('NOT_FOUND', 'workspace not found', jsonb_build_object('entity', 'workspace')); end if;
  if public.user_workspace_role(p_workspace_id) is distinct from 'owner' then
    perform public.orb_raise('NOT_FOUND', 'workspace not found or no access', jsonb_build_object('entity', 'workspace'));
  end if;

  select count(*), count(c.id) into v_boards, v_cards
  from public.boards b
  left join public.cards c on c.board_id = b.id
  where b.workspace_id = p_workspace_id;

  if v_boards = 0 then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'boards_purged', 0, 'cards_deleted', 0));
  end if;

  perform set_config('orbit.purge', 'on', true);
  delete from public.boards where workspace_id = p_workspace_id;

  -- A workspace-wide purge reaches everyone: each member (except the
  -- actor) learns what disappeared on their next dashboard visit.
  perform public.notify((
    select jsonb_agg(to_jsonb(x) || jsonb_build_object('workspace_id', p_workspace_id))
    from (
      select wm.user_id, 'workspace_purged', auth.uid(),
         'purged every board in this workspace — ' || v_boards || ' board' ||
         case when v_boards = 1 then '' else 's' end || ' and ' || v_cards ||
         ' card' || case when v_cards = 1 then '' else 's' end || ' removed permanently'
  from public.workspace_members wm
  where wm.workspace_id = p_workspace_id
    and wm.user_id is distinct from auth.uid()
    ) as x(user_id, kind, actor_id, body)));

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'boards_purged', v_boards, 'cards_deleted', v_cards));
end;
$function$;

CREATE OR REPLACE FUNCTION public.self_request_board_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_ws uuid;
  -- The one reply, shared by every path so it cannot leak which one
  -- ran (existence, membership, dedupe, recording — all identical).
  v_reply jsonb := jsonb_build_object('ok', true, 'data', jsonb_build_object('requested', true));
begin
  -- The per-op contract (ADR-5): the acting user must be the JWT
  -- subject — the requester is always the caller, never an argument.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- A malformed id is just "a board that does not exist": never a cast
  -- error (that would break the neutral contract), never a probe.
  if coalesce(p_arg->>'board_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return v_reply;
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  -- SECURITY DEFINER: the one read board RLS would deny. Not found or a
  -- legacy pre-workspace row → the same neutral reply.
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if v_ws is null then
    return v_reply;
  end if;
  -- Conservative recording: only members of the board's workspace may
  -- create a request (the 403 viewer the page is for). Anyone else gets
  -- the same neutral reply and nothing is written.
  if not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws and wm.user_id = p_user_id
  ) then
    return v_reply;
  end if;
  -- The per-op scope/op checks (mcp_exec meanings), for the day an MCP
  -- tool reaches this function. Failure stays silent: the neutral reply
  -- reveals nothing, where OUT_OF_SCOPE would confirm the board exists.
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'request_board_access', v_ws) then
    return v_reply;
  end if;
  -- The op's dedupe (0090), inlined: a pending (board, subject) request
  -- sends nothing new. access_request_pending() cannot be reused here —
  -- it answers only for boards the caller can already see.
  if exists (
    select 1 from public.notifications n
    join public.events e on e.id = n.event_id
    where e.kind = 'access_request'
      and e.board_id = v_board_id
      and n.seen_at is null
      and e.subject = public.person_of(v_ws, p_user_id)
  ) then
    return v_reply;
  end if;
  -- The ask, the same insert the request_board_access op runs (0103)
  -- with the caller as both actor and subject: every workspace
  -- owner/admin except the caller gets one access_request row. No
  -- access is granted here — resolve_access_request does that.
  perform public.notify((
    select jsonb_agg(to_jsonb(x))
    from (
      select wm.user_id, 'access_request', v_board_id, p_user_id, p_user_id, null
  from public.workspace_members wm
  where wm.workspace_id = v_ws
    and wm.role in ('owner', 'admin')
    and wm.user_id <> p_user_id
    ) as x(user_id, kind, board_id, actor_id, subject_id, body)));
  return v_reply;
end;
$function$;


create or replace function public.access_request_pending(p_board_id uuid, p_user_id uuid, p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.user_board_access(p_board_id) is not null
     and exists (
       select 1
       from public.notifications n
       join public.events e on e.id = n.event_id
       join public.boards b on b.id = e.board_id
       where e.kind = 'access_request'
         and e.board_id = p_board_id
         and n.seen_at is null
         and e.subject = coalesce(p_team_id, public.person_of(b.workspace_id, p_user_id))
     )
$$;

create or replace function public.mcp_dismiss_access_requests(p_board_id uuid, p_user_id uuid, p_team_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_askers  uuid[];
  v_cards   uuid[];
  v_pairs   jsonb;
  v_subject uuid;
begin
  if not exists (
    select 1 from public.boards b
    join public.workspace_members wm on wm.workspace_id = b.workspace_id
    where b.id = p_board_id
      and wm.user_id = auth.uid()
      and wm.role in ('owner', 'admin')
  ) then
    perform public.orb_raise('FORBIDDEN', 'only workspace owners and admins can resolve access requests', jsonb_build_object('entity', 'workspace'));
  end if;
  select coalesce(p_team_id, public.person_of(b.workspace_id, p_user_id)) into v_subject
  from public.boards b where b.id = p_board_id;

  with pending as (
    select n.id, public.account_of(e.actor_id) as asker, e.card_id
    from public.notifications n
    join public.events e on e.id = n.event_id
    where e.kind = 'access_request' and e.board_id = p_board_id and n.seen_at is null
      and e.subject = v_subject
  ), gone as (
    delete from public.notifications n using pending p where n.id = p.id
  )
  select coalesce(array_agg(distinct asker) filter (where asker is not null), '{}'::uuid[]),
         coalesce(array_agg(distinct card_id) filter (where card_id is not null), '{}'::uuid[]),
         coalesce(jsonb_agg(distinct jsonb_build_object('actor_id', asker, 'card_id', card_id))
                    filter (where asker is not null and card_id is not null), '[]'::jsonb)
  into v_askers, v_cards, v_pairs
  from pending;
  return jsonb_build_object('askers', to_jsonb(v_askers), 'cards', to_jsonb(v_cards), 'pairs', v_pairs);
end;
$$;

CREATE OR REPLACE FUNCTION public.mcp_mark_notification_read(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'mark_notification_read', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  update public.notifications n set seen_at = now()
  where n.id = (p_arg->>'notification_id')::uuid and n.account_id = p_user_id
    and (p_scope is null or exists (
      select 1 from public.events e join public.boards b on b.id = e.board_id
      where e.id = n.event_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'mark_notification_read', b.workspace_id)));
  if not found then perform public.orb_raise('NOT_FOUND', 'notification not found', jsonb_build_object('entity', 'notification')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('notification_id', (p_arg->>'notification_id')::uuid, 'seen', true));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_mark_notification_unread(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'mark_notification_unread', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  update public.notifications n set seen_at = null
  where n.id = (p_arg->>'notification_id')::uuid and n.account_id = p_user_id
    and (p_scope is null or exists (
      select 1 from public.events e join public.boards b on b.id = e.board_id
      where e.id = n.event_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'mark_notification_unread', b.workspace_id)));
  if not found then perform public.orb_raise('NOT_FOUND', 'notification not found', jsonb_build_object('entity', 'notification')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('notification_id', (p_arg->>'notification_id')::uuid, 'seen', false));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_mark_all_notifications_read(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_count int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'mark_all_notifications_read', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  update public.notifications n set seen_at = now()
  where n.account_id = p_user_id and n.seen_at is null
    and (p_scope is null or exists (
          select 1 from public.events e join public.boards b on b.id = e.board_id
          where e.id = n.event_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'mark_all_notifications_read', b.workspace_id)));
  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('marked', v_count));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_list_notifications(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  -- Account-level op: granted via the '*' bucket when the
  -- connection uses per-workspace permissions.
  if not public.mcp_op_ok(p_ws_ops, 'list_notifications', null) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission', jsonb_build_object('entity', 'connection'));
  end if;

  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'body', p.body, 'board_id', p.board_id,
        'card_id', p.card_id, 'actor_id', p.actor_id, 'subject_id', p.subject_id,
        'actor_name', p.actor_name, 'subject_name', p.subject_name,
        'subject_team_id', p.subject_team_id, 'subject_team_name', p.subject_team_name,
        'card_number', p.card_number, 'card_title', p.card_title, 'board_name', p.board_name,
        'href', p.href,
        'seen', p.seen_at is not null, 'created_at', p.created_at
      ) order by p.created_at desc, p.id desc)
      from (
        select n.id, e.kind, e.detail->>'body' as body, e.board_id, e.card_id,
               actor.account_id as actor_id,
               case when subj.kind = 'person' then subj.account_id end as subject_id,
               case when subj.kind <> 'person' then subj.id end as subject_team_id,
               e.detail->>'href' as href, n.seen_at, n.created_at,
               actor.name as actor_name,
               case when subj.kind = 'person' then subj.name end as subject_name,
               case when subj.kind <> 'person' then subj.name end as subject_team_name,
               (select c.number from public.cards c where c.id = e.card_id) as card_number,
               (select c.title from public.cards c where c.id = e.card_id) as card_title,
               (select b.name from public.boards b where b.id = e.board_id) as board_name
        from public.notifications n
        join public.events e on e.id = n.event_id
        left join public.teams actor on actor.id = e.actor_id
        left join public.teams subj on subj.id = e.subject
        where n.account_id = p_user_id
          and (p_scope is null or exists (
            select 1 from public.boards b
            where b.id = e.board_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'list_notifications', b.workspace_id)))
          and (coalesce(p_arg->>'filter', 'all') <> 'unread' or n.seen_at is null)
          and (coalesce(p_arg->>'filter', 'all') <> 'read' or n.seen_at is not null)
          and (v_cur_key is null or (n.created_at, n.id) <= (v_cur_key::timestamptz, v_cur_id))
        order by n.created_at desc, n.id desc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select n.created_at::text || '|' || n.id::text
      from public.notifications n
      join public.events e on e.id = n.event_id
      where n.account_id = p_user_id
        and (p_scope is null or exists (
          select 1 from public.boards b
          where b.id = e.board_id and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'list_notifications', b.workspace_id)))
        and (coalesce(p_arg->>'filter', 'all') <> 'unread' or n.seen_at is null)
        and (coalesce(p_arg->>'filter', 'all') <> 'read' or n.seen_at is not null)
        and (v_cur_key is null or (n.created_at, n.id) <= (v_cur_key::timestamptz, v_cur_id))
      order by n.created_at desc, n.id desc
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_get_card_events(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_card_id uuid;
  v_cur text;
  v_cur_key text;
  v_limit int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  -- The card's activity timeline: created, renamed, priority changes,
  -- description edits, list moves, assignee changes. Oldest first.
  -- ADR-4: reads the events log; the id cursor is the bigint identity
  -- (monotonic — created_at alone cannot order a same-second burst).
  v_card_id := (p_arg->>'card_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.cards c where c.id = v_card_id) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id))
       or not public.mcp_op_ok(p_ws_ops, 'get_card_events', (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  if v_cur is not null and public.mcp_cursor_int(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_int(v_cur);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'detail', p.detail,
        'actor_id', p.actor_id,
        'actor_name', (select t.name from public.teams t where t.id = p.actor_id),
        'created_at', p.created_at, 'agent', p.agent
      ) order by p.id)
      from (
        select e.id, e.kind, e.detail, e.actor_id, e.created_at, e.agent
        from public.events e
        where e.card_id = v_card_id and e.audience = 'board'
          and (v_cur_key is null or e.id > v_cur_key::bigint)
        order by e.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      -- id leads: mcp_cursor_int parses the FIRST pipe part, and the
      -- id alone is the cursor (monotonic identity).
      select e.id::text || '|' || e.created_at::text
      from public.events e
      where e.card_id = v_card_id and e.audience = 'board'
        and (v_cur_key is null or e.id > v_cur_key::bigint)
      order by e.id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.changes_since_board(p_board_id uuid, p_since_rev bigint, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_head    bigint;
  v_oldest  bigint;
  v_count   bigint;
  v_changes jsonb;
  v_limit   integer := greatest(coalesce(p_limit, 200), 1);
begin
  -- The head cursor. No revision row = the board is gone (0032's
  -- cascade): nothing can be replayed or folded onto it.
  select revision into v_head
  from public.board_revisions
  where board_id = p_board_id;
  if v_head is null then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', null);
  end if;

  -- Current or ahead: nothing to fold. Empty changes, head echoed —
  -- the client's cursor never moves backwards off this answer.
  if p_since_rev is null or p_since_rev >= v_head then
    return jsonb_build_object('mode', 'changes', 'head_rev', v_head,
                              'changes', '[]'::jsonb);
  end if;

  -- Retention: the gap must start inside the replayable window (the
  -- rev-stamped era; a future events-retention job tightens this the
  -- same way). A partial window would look converged and stay stale.
  select min(rev) into v_oldest
  from public.events
  where board_id = p_board_id and rev is not null and audience = 'board';
  if v_oldest is null or p_since_rev < v_oldest - 1 then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', v_head);
  end if;

  -- The bound: zero replayable changes, or more than v_limit of them,
  -- is a snapshot, not a (worse) guess. Zero means every bump in the
  -- gap logged no event (the 0130 coverage gap) — the head may carry
  -- row changes the log never recorded, so only a snapshot is honest.
  -- Over the limit, a truncated replay has the same lie as a partial
  -- window. Both counts are bounded: stop at v_limit + 1.
  select count(*) into v_count
  from (
    select 1 from public.events
    where board_id = p_board_id and rev > p_since_rev and audience = 'board'
    limit v_limit + 1
  ) bounded;
  if v_count = 0 or v_count > v_limit then
    return jsonb_build_object('mode', 'snapshot', 'head_rev', v_head);
  end if;

  -- The changes: log entries past since_rev, each with the CURRENT row
  -- read back through the caller's RLS (a row deleted or hidden during
  -- the gap reads NULL — the client folds a delete; that IS the
  -- removal signal). op is 0130's kind→op mapping, verbatim.
  select coalesce(jsonb_agg(c.change order by c.change_id), '[]'::jsonb)
  into v_changes
  from (
    select r.change_id, jsonb_build_object(
      'change_id', r.change_id,
      'rev',       r.rev,
      'entity',    r.entity,
      'id',        r.id,
      'op',        r.op,
      'kind',      r.kind,
      'row', case
        when r.op = 'delete' then null
        when r.entity = 'list' then (
          select jsonb_build_object(
            'id',          l.id,
            'board_id',    l.board_id,
            'name',        l.name,
            'position',    l.position,
            'description', l.description,
            'client_op',   l.client_op,
            'created_at',  l.created_at)
          from public.lists l where l.id = r.id)
        when r.entity = 'card' then (
          select jsonb_build_object(
            'id',          c.id,
            'board_id',    c.board_id,
            'list_id',     c.list_id,
            'number',      c.number,
            'title',       c.title,
            'description', c.description,
            'position',    c.position,
            'priority',    c.priority,
            'resolved_at', c.resolved_at,
            'resolved_by', c.resolved_by,
            'created_by',  c.created_by,
            'client_op',   c.client_op,
            'created_at',  c.created_at,
            'updated_at',  c.updated_at)
          from public.cards c where c.id = r.id)
        when r.entity = 'board' then (
          select jsonb_build_object(
            'id',                b.id,
            'name',              b.name,
            'description',       b.description,
            'workspace_id',      b.workspace_id,
            'created_by',        b.created_by,
            'access_delegation', b.access_delegation,
            'client_op',         b.client_op,
            'retired_at',        b.retired_at,
            'retired_by',        b.retired_by,
            'created_at',        b.created_at,
            'updated_at',        b.updated_at)
          from public.boards b where b.id = p_board_id)
        when r.entity = 'comment' then (
          select jsonb_build_object(
            'id',          cc.id,
            'card_id',     cc.card_id,
            'board_id',    cc.board_id,
            'workspace_id', cc.workspace_id,
            'user_id',     cc.user_id,
            'body',        cc.body,
            'seq',         cc.seq,
            'client_op',   cc.client_op,
            'agent',       cc.agent,
            'edited_at',   cc.edited_at,
            'created_at',  cc.created_at)
          from public.card_comments cc where cc.id = r.id)
        when r.entity = 'message' then (
          select jsonb_build_object(
            'id',           bm.id,
            'board_id',     bm.board_id,
            'workspace_id', bm.workspace_id,
            'user_id',      bm.user_id,
            'body',         bm.body,
            'seq',          bm.seq,
            'client_op',    bm.client_op,
            'agent',        bm.agent,
            'edited_at',    bm.edited_at,
            'created_at',   bm.created_at)
          from public.board_messages bm where bm.id = r.id)
        else null
      end
    ) as change
    from (
      select e.id as change_id,
             e.rev,
             e.entity_type as entity,
             e.entity_id   as id,
             e.kind,
             case
               when e.kind in ('created', 'list.created', 'board.created',
                               'comment.created', 'chat.message')
                 then 'insert'
               when e.kind = 'list.deleted' then 'delete'
               else 'update'
             end as op
      from public.events e
      where e.board_id = p_board_id and e.rev > p_since_rev and e.audience = 'board'
      order by e.id
      limit v_limit
    ) r
  ) c;

  return jsonb_build_object('mode', 'changes', 'head_rev', v_head,
                            'changes', v_changes);
end;
$function$;

CREATE OR REPLACE FUNCTION public.rt_board_broadcast_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board  uuid;
  v_rev    bigint;
  v_topic  text;
begin
  -- Only board history rides the board topic.
  if new.audience <> 'board' then
    return null;
  end if;
  v_board := new.board_id;

  if v_board is null
     or not exists (select 1 from public.boards b where b.id = v_board) then
    return null;
  end if;

  select br.revision into v_rev
  from public.board_revisions br
  where br.board_id = v_board;
  if v_rev is null then
    return null;
  end if;

  select 'board:' || v_board || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'board' and tv.scope_id = v_board
  ), 1)
  into v_topic;

  begin
    perform realtime.send(
      jsonb_build_object(
        'entity', 'event',
        'id',     new.id,
        'op',     'insert',
        'rev',    v_rev,
        'row', jsonb_build_object(
          'id',          new.id,
          'actor_id',    new.actor_id,
          'kind',        new.kind,
          'entity_type', new.entity_type,
          'entity_id',   new.entity_id,
          'board_id',    new.board_id,
          'card_id',     new.card_id,
          'tag_ids',     new.tag_ids,
          'detail',      new.detail,
          'agent',       new.agent,
          'created_at',  new.created_at
        )),
      'insert', v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rt_user_broadcast_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user  uuid;
  v_id    uuid;
  v_topic text;
  v_op    text;
begin
  v_user := coalesce(new.account_id, old.account_id);
  v_id   := coalesce(new.id, old.id);
  v_op   := lower(TG_OP);

  -- A dead recipient (the account-delete cascade removing the inbox
  -- rows): no personal topic worth waking — skip.
  if v_user is null
     or not exists (select 1 from public.profiles p where p.id = v_user) then
    return null;
  end if;

  v_topic := 'user:' || v_user;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'notification', 'id', v_id, 'op', v_op),
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.membership_changed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ws      uuid;
  v_user    uuid;
  v_team    uuid;
  v_op      text;
  v_rev     bigint;
  v_topic   text;
  v_row     jsonb;
begin
  if tg_table_name = 'teams' then
    v_team := new.id;
    v_ws := new.workspace_id;
    v_user := new.account_id;
    v_op := 'update';
    -- A returning or departing person's role without a seat is not news.
    if not exists (select 1 from public.team_members s where s.team_id = v_team) then
      return null;
    end if;
  else
    v_team := coalesce(new.team_id, old.team_id);
    v_user := coalesce(new.user_id, old.user_id);
    v_ws := coalesce(new.workspace_id, old.workspace_id,
                     (select t.workspace_id from public.teams t where t.id = v_team));
    v_op := lower(tg_op);
  end if;
  if v_ws is null or v_user is null then
    return null;
  end if;

  if coalesce(current_setting('orbit.workspace_dying', true), '') <> 'on'
     and exists (select 1 from public.workspaces w where w.id = v_ws) then
    insert into public.workspace_revisions (workspace_id, revision)
    values (v_ws, 1)
    on conflict (workspace_id)
      do update set revision = public.workspace_revisions.revision + 1
    returning revision into v_rev;
    if v_op <> 'update' then
      insert into public.events (
        workspace_id, actor_id, subject, kind, entity_type, entity_id, audience)
      values (
        v_ws, public.person_of(v_ws, auth.uid()), v_team,
        case when v_op = 'insert' then 'member_joined' else 'member_left' end,
        'workspace', v_ws, 'workspace');
    end if;
    select 'workspace:' || v_ws || ':' || coalesce((
      select tv.version from public.realtime_topic_versions tv
      where tv.scope = 'workspace' and tv.scope_id = v_ws
    ), 1) into v_topic;
    if v_op <> 'delete' then
      select jsonb_build_object('workspace_id', v_ws, 'user_id', v_user,
                                'role', t.workspace_role, 'created_at', s.created_at)
        into v_row
      from public.teams t
      join public.team_members s on s.team_id = t.id and s.user_id = v_user
      where t.id = v_team;
    end if;
    begin
      perform realtime.send(
        jsonb_build_object('entity', 'workspace_member', 'id', v_ws, 'op', v_op, 'rev', v_rev)
          || case when v_row is null then '{}'::jsonb
                  else jsonb_build_object('row', v_row) end,
        v_op, v_topic, true);
    exception when others then
      null; -- the write stands even when the send fails
    end;
  end if;

  if exists (select 1 from public.profiles p where p.id = v_user) then
    begin
      perform realtime.send(
        jsonb_build_object('entity', 'workspace_member', 'id', v_ws, 'op', v_op),
        v_op, 'user:' || v_user, true);
    exception when others then
      null;
    end;
  end if;
  return null;
end;
$function$;
