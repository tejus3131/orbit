-- 0167: an agent has an inbox of its own, and says once that it is finished.
--
-- 1. get_updates. An agent read its person's notifications: its own echoes
--    were in there, and the person's answer to its question was not, because
--    nobody is told of their own doing. Marking them read emptied the person's
--    bell. Now each connection reads what others did on the cards it works on,
--    from a place of its own.
-- 2. finish_card. Comment, status line, move and release were four calls, and
--    a card could be finished without its person hearing a word.
-- ADR-0040.

-- ── which connection did it ─────────────────────────────────────────────
-- The name (0154) is for people and two connections can share one. No foreign
-- key: what happened stays when the connection is gone.
alter table public.events add column connection_id uuid;
create index events_connection_idx on public.events (connection_id, id) where connection_id is not null;

-- As with the name: only the dispatcher says it, whatever a caller sends.
create function public.orbit_stamp_connection_id()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.connection_id := case
    when coalesce(current_setting('orbit.agent', true), '') = 'true'
    then nullif(current_setting('orbit.connection_id', true), '')::uuid
  end;
  return new;
end;
$$;
revoke all on function public.orbit_stamp_connection_id() from public, anon, authenticated;
create trigger events_connection_id
  before insert on public.events
  for each row execute function public.orbit_stamp_connection_id();

-- Work under way keeps its connection, where the name says which one it was.
update public.events e
set connection_id = t.id
from public.api_tokens t
join public.teams p on p.account_id = t.user_id and p.kind = 'person'
where e.agent and e.actor_id = p.id and e.connection_name = t.name
  and e.created_at > now() - interval '30 days'
  and not exists (select 1 from public.api_tokens o
                  where o.user_id = t.user_id and o.name = t.name and o.id <> t.id);

-- ── how far each connection has read ────────────────────────────────────
create table public.connection_reads (
  token_id   uuid primary key references public.api_tokens (id) on delete cascade,
  event_id   bigint not null,
  updated_at timestamptz not null default now()
);
alter table public.connection_reads enable row level security;
revoke all on public.connection_reads from public, anon, authenticated;
grant select, insert, update, delete on public.connection_reads to service_role;

-- The place of one of the caller's own connections; with p_done it moves on,
-- never back: two runs may share a connection.
create function public.connection_read(p_token_id uuid, p_done bigint default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_at bigint;
begin
  if not exists (select 1 from public.api_tokens t where t.id = p_token_id and t.user_id = auth.uid()) then
    return null;
  end if;
  if p_done is not null then
    -- Not past what exists, or a wrong number would hide what comes next.
    insert into public.connection_reads as r (token_id, event_id)
    values (p_token_id, least(p_done, (select coalesce(max(id), 0) from public.events)))
    on conflict (token_id) do update
      set event_id = greatest(r.event_id, excluded.event_id), updated_at = now();
  end if;
  select r.event_id into v_at from public.connection_reads r where r.token_id = p_token_id;
  return v_at;
end;
$$;
revoke all on function public.connection_read(uuid, bigint) from public, anon;
grant execute on function public.connection_read(uuid, bigint) to authenticated, service_role;

-- ── get_updates ─────────────────────────────────────────────────────────
-- Oldest first, by event. In it: what people did on a card this connection
-- acted on in the last 30 days, mentions of its person, and cards newly
-- assigned to its person. Never what this connection did itself.
create function public.mcp_get_updates(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_me    uuid := nullif(current_setting('orbit.connection_id', true), '')::uuid;
  v_limit int := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_after bigint;
  v_done  bigint;
  v_at    bigint;
  v_mine  uuid[];
  v_items jsonb;
  v_last  bigint;
  v_more  boolean;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if coalesce(p_arg->>'done', '') !~ '^[0-9]{0,18}$' or coalesce(p_arg->>'after', '') !~ '^[0-9]{0,18}$' then
    perform public.orb_raise('VALIDATION', 'done and after take a position that get_updates returned');
  end if;
  v_done := nullif(p_arg->>'done', '')::bigint;
  v_after := nullif(p_arg->>'after', '')::bigint;
  v_at := public.connection_read(v_me, v_done);
  v_after := coalesce(v_after, v_at);

  select coalesce(array_agg(distinct coalesce(e.card_id, (e.detail->>'card_id')::uuid)), '{}') into v_mine
  from public.events e
  where e.connection_id = v_me and e.audience = 'board' and e.created_at > now() - interval '30 days';

  with my_boards as (
    select b.id, b.name from public.boards b
    where b.retired_at is null and public.mcp_scope_ok(p_scope, b.workspace_id)
      and public.mcp_op_ok(p_ws_ops, 'get_cards', b.workspace_id)
  ), my_teams as (
    select tm.team_id::text as id from public.team_members tm where tm.user_id = p_user_id
  ), found as (
    select e.id, e.created_at, e.agent, e.connection_name, e.actor_id, e.board_id, b.name as board_name,
           coalesce(e.card_id, (e.detail->>'card_id')::uuid) as card_id,
           case e.kind when 'comment.created' then 'comment' when 'assignees' then 'assigned' else e.kind end as kind,
           case when e.kind = 'comment.created' then e.entity_id end as comment_id,
           case when e.kind = 'mention' then e.detail->>'body'
                when e.kind in ('moved', 'renamed') then e.detail->>'to' end as said
    from my_boards b
    join public.events e on e.board_id = b.id
    where (v_after is null or e.id > v_after) and e.created_at > now() - interval '30 days'
      and (v_after is not null or e.created_at > now() - interval '7 days')
      -- Ids are given out before a write lands. A moment's wait, so that one
      -- landing late is not passed over for good.
      and e.created_at < clock_timestamp() - interval '1 second'
      and e.connection_id is distinct from v_me
      and case e.audience
        when 'board' then
          (not e.agent and coalesce(e.card_id, (e.detail->>'card_id')::uuid) = any (v_mine)
            and e.kind in ('comment.created', 'moved', 'renamed', 'description', 'priority', 'resolved', 'unresolved', 'released'))
          or (e.kind = 'assignees' and exists (
                select 1 from jsonb_array_elements(e.detail->'added') a join my_teams t on t.id = a->>'id'))
        when 'inbox' then
          -- On a card of its own the comment itself is above.
          e.kind = 'mention' and not coalesce(e.card_id = any (v_mine), false) and exists (
            select 1 from public.notifications n where n.event_id = e.id and n.account_id = p_user_id)
        else false end
    order by e.id
    limit v_limit + 1
  ), page as (select f.* from found f order by f.id limit v_limit)
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'kind', case when q.q is not null then 'answer' else p.kind end,
           'card_id', c.id, 'card_number', c.number, 'card_title', c.title,
           'board_id', p.board_id, 'board_name', p.board_name,
           'comment_id', p.comment_id,
           'question', q.q->'question',
           'body', case when q.q is not null then q.q->>'answer'
                        when p.comment_id is not null then left(m.body, 500) else p.said end,
           'actor_name', actor.name, 'agent', p.agent, 'connection_name', p.connection_name,
           'resolved', case when c.resolved_at is not null then true end,
           'created_at', p.created_at)) order by p.id) filter (where p.comment_id is null or m.id is not null), '[]'::jsonb),
         max(p.id), (select count(*) > v_limit from found)
  into v_items, v_last, v_more
  from page p
  left join public.cards c on c.id = p.card_id
  left join public.teams actor on actor.id = p.actor_id
  -- A comment as it reads now; one that was deleted is not news.
  left join public.messages m on m.id = p.comment_id and m.deleted_at is null
  left join lateral (
    select t.q from jsonb_array_elements(c.questions) t(q)
    where t.q->>'comment_id' = p.comment_id::text limit 1) q on p.comment_id is not null;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', v_items,
    'position', coalesce(v_last, v_after, 0)::text,
    'more', v_more));
end;
$function$;
revoke all on function public.mcp_get_updates(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_get_updates(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- ── finish_card ─────────────────────────────────────────────────────────
alter table public.events drop constraint events_notice_kind;
alter table public.events add constraint events_notice_kind check (
  audience = 'board' or kind in (
    'mention', 'assignment', 'comment', 'chat', 'invite',
    'access_request', 'access_provided', 'access_denied', 'access_granted', 'access_revoked',
    'role_changed', 'team_added', 'team_removed', 'workspace_purged',
    'member_joined', 'member_left', 'waiting', 'finished'));

-- 0162, plus 'finished': the bell shows it, and no phone rings for it.
create or replace function public.queue_agent_push()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.agent_pushes (notification_id)
  select new.id from public.events e
   where e.id = new.event_id and e.agent and e.kind not in ('chat', 'finished')
     and exists (select 1 from public.push_subscriptions s where s.user_id = new.account_id);
  return null;
end $$;

-- One notice says it: the comment's own notices about this card are dropped,
-- and everyone they would have told is told this instead, with the person the
-- agent works for and whoever is on the card. Not those who have an unread
-- notice that the card waits for them: a blocked card says it that way.
create function public.notify_finished(p_card_id uuid, p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_card  public.cards;
  v_body  text;
  v_from  timestamptz;
  v_near  uuid[];
  v_told  uuid[];
begin
  if auth.uid() is null or coalesce(current_setting('orbit.agent', true), '') <> 'true' then
    perform public.orb_raise('FORBIDDEN', 'only an agent finishes a card this way', jsonb_build_object('entity', 'card'));
  end if;
  select * into v_card from public.cards where id = p_card_id;
  select m.body, m.created_at into v_body, v_from from public.messages m
  where m.id = p_comment_id and m.card_id = p_card_id and public.account_of(m.author) = auth.uid();
  if v_card.id is null or v_body is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- The person the agent works for, and whoever is on the card.
  select array_agg(x.account) into v_near
  from (select auth.uid() as account
        union select tm.user_id from public.card_assignees a
          join public.team_members tm on tm.team_id = a.team_id where a.card_id = p_card_id) x;
  -- Whoever follows the card quietly keeps the quiet line about the comment.
  with gone as (
    delete from public.notifications n using public.events e
    where e.id = n.event_id and e.card_id = p_card_id and e.audience = 'inbox'
      and (e.kind = 'comment' or (e.kind = 'chat' and n.account_id = any (v_near)))
      and e.connection_id is not distinct from nullif(current_setting('orbit.connection_id', true), '')::uuid
      and e.agent and e.created_at >= v_from and n.seen_at is null
    returning n.account_id)
  select v_near || coalesce(array_agg(account_id), '{}') into v_told from gone;
  select array_agg(distinct x.account) into v_told
  from unnest(v_told) x(account)
  where x.account is not null
    and x.account is distinct from public.untold_actor(auth.uid())
    and public.user_board_access_for(v_card.board_id, x.account) is not null
    and not exists (
      select 1 from public.notifications n join public.events e on e.id = n.event_id
      where n.account_id = x.account and n.seen_at is null and e.card_id = p_card_id and e.kind = 'waiting')
    -- A mention in the summary has told them.
    and not exists (
      select 1 from public.notifications n join public.events e on e.id = n.event_id
      where n.account_id = x.account and e.card_id = p_card_id and e.kind = 'mention' and e.agent
        and e.created_at >= v_from);
  if v_told is not null then
    perform public.notify((
      select jsonb_agg(jsonb_build_object(
        'user_id', t, 'kind', 'finished', 'card_id', p_card_id, 'board_id', v_card.board_id,
        'actor_id', auth.uid(), 'body', left(v_body, 200)))
      from unnest(v_told) t));
  end if;
end;
$$;
revoke all on function public.notify_finished(uuid, uuid) from public, anon;
grant execute on function public.notify_finished(uuid, uuid) to authenticated, service_role;

-- Built from the ops it replaces, so each keeps its own checks and its line in
-- the history, and all of it happens or none.
create function public.mcp_finish_card(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_card    jsonb := jsonb_build_object('card_id', p_arg->>'card_id');
  v_outcome text := p_arg->>'outcome';
  v_summary text := btrim(coalesce(p_arg->>'summary', ''));
  v_op      uuid := nullif(p_arg->>'client_op', '')::uuid;
  v_text    text;
  v_said    jsonb;
  v_moved   jsonb;
  v_link    jsonb;
  v_repeat  boolean;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if coalesce(v_outcome, '') not in ('done', 'blocked', 'gave_up') then
    perform public.orb_raise('VALIDATION', 'outcome must be done, blocked or gave_up', jsonb_build_object('entity', 'card'));
  end if;
  if v_summary = '' or length(v_summary) > 3900 then
    perform public.orb_raise('VALIDATION', 'summary must be 1 to 3900 characters', jsonb_build_object('entity', 'card'));
  end if;
  v_text := case v_outcome when 'done' then 'Done: ' when 'blocked' then 'Blocked: ' else 'Gave up: ' end || v_summary;
  v_repeat := v_op is not null and exists (
    select 1 from public.messages m where m.client_op = v_op and public.account_of(m.author) = p_user_id);
  v_said := public.mcp_add_comment(p_user_id, v_card || jsonb_strip_nulls(jsonb_build_object(
    'body', v_text, 'client_op', v_op)), p_scope, p_ws_ops);
  if not v_repeat then
    for v_link in select * from jsonb_array_elements(coalesce(nullif(p_arg->'links', 'null'), '[]')) loop
      perform public.mcp_add_card_link(p_user_id, v_link || v_card, p_scope, p_ws_ops);
    end loop;
    if nullif(p_arg->>'list_id', '') is not null then
      v_moved := public.mcp_move_card(p_user_id, v_card || jsonb_build_object('list_id', p_arg->>'list_id'), p_scope, p_ws_ops);
    end if;
    perform public.mcp_set_card_status(p_user_id, v_card || jsonb_build_object(
      'line', left(regexp_replace(v_text, '\s+', ' ', 'g'), 140), 'needs_you', v_outcome = 'blocked'), p_scope, p_ws_ops);
    if nullif(p_arg->>'claim_token', '') is not null then
      perform public.mcp_release_card(p_user_id, v_card || jsonb_build_object('claim_token', p_arg->>'claim_token'), p_scope, p_ws_ops);
    end if;
    perform public.notify_finished((p_arg->>'card_id')::uuid, (v_said->'data'->>'comment_id')::uuid);
  end if;
  return jsonb_build_object('ok', true, 'data', v_card || jsonb_build_object(
      'outcome', v_outcome, 'comment_id', v_said->'data'->'comment_id',
      'moved', v_moved is not null, 'resolved', coalesce((v_moved->'data'->>'resolved')::boolean, false),
      'repeated', v_repeat));
end;
$function$;
revoke all on function public.mcp_finish_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_finish_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- 0166, plus finish_card.
create or replace function public.assert_claim_held(p_op text, p_arg jsonb, p_scope uuid[], p_ws_ops jsonb)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_id    uuid;
  v_ws    uuid;
  v_claim jsonb;
  v_live  jsonb;
  v_token uuid;
begin
  if p_op not in ('update_card', 'move_card', 'resolve_card', 'set_card_status', 'finish_card')
     or current_setting('orbit.agent', true) is distinct from 'true' then
    return;
  end if;
  v_id := (p_arg->>'card_id')::uuid;
  select b.workspace_id into v_ws
  from public.cards c join public.boards b on b.id = c.board_id
  where c.id = v_id and c.resolved_at is null;
  -- What this connection may not do, the op itself refuses, with its reason.
  if v_ws is null or not public.mcp_scope_ok(p_scope, v_ws)
     or not public.mcp_op_ok(p_ws_ops, case when p_op in ('set_card_status', 'finish_card') then 'update_card' else p_op end, v_ws) then
    return;
  end if;
  -- A repeat of a finish that went through: it let the claim go itself.
  if p_op = 'finish_card' and exists (
    select 1 from public.messages m
    where m.client_op = nullif(p_arg->>'client_op', '')::uuid and m.card_id = v_id) then
    return;
  end if;
  -- Locked until the change is written, so no claim slips in between.
  select c.claim into v_claim from public.cards c where c.id = v_id for update;
  if not found then
    return;
  end if;
  v_live := public.live_claim(v_claim);
  v_token := nullif(p_arg->>'claim_token', '')::uuid;
  if v_token is not null then
    if v_claim->>'key' = public.claim_key(v_token) then
      return;
    end if;
  elsif v_live is null
     or v_live->>'connection_name' is not distinct from nullif(current_setting('orbit.connection', true), '') then
    return;
  end if;
  perform public.orb_raise('CONFLICT',
    case when v_token is not null then 'you no longer hold this card: ' else '' end
    || coalesce('claimed by "' || (v_live->>'label') || '" until '
                || to_char((v_live->>'expires_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                || '. Leave it to them; comments still work',
                'the claim was released. Read the card, then claim it again'),
    jsonb_build_object('entity', 'card', 'field', 'claim'));
end;
$$;

-- 0166, plus the connection's id and the two ops.
CREATE OR REPLACE FUNCTION public.mcp_exec(p_user_id uuid, p_op text, p_arg jsonb DEFAULT '{}'::jsonb, p_workspace_ids uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb, p_token_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  -- The thin dispatcher (ADR-5): every op is a one-line dispatch to its
  -- per-op function — this head only prepares the shared session context.
  v_scope uuid[];
begin
  -- Agent provenance: every insert this function makes is agent-made.
  -- The BEFORE INSERT triggers on events / board_messages /
  -- card_comments / notifications read this transaction-local flag and
  -- stamp NEW.agent — future insert sites are marked automatically.
  -- Except a click in a panel (0164): that is the person, and only
  -- panel_click_exec says so.
  perform set_config('orbit.agent',
    case when current_setting('orbit.panel', true) = 'true' then '' else 'true' end, true);
  -- And which connection made them, read here: past the role switch below the
  -- tokens are out of reach.
  perform set_config('orbit.connection',
    coalesce((select t.name from public.api_tokens t where t.id = p_token_id), ''), true);
  perform set_config('orbit.connection_id', coalesce(p_token_id::text, ''), true);
  if p_user_id is null or not exists (select 1 from public.accounts where id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- A pending account is on its way out (0145): no agent acts for it.
  if exists (select 1 from public.account_deletions d where d.account_id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'this account is scheduled for deletion',
                             jsonb_build_object('entity', 'user'));
  end if;

  -- Become the PAT's user: everything below obeys RLS as the web UI does.
  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user_id, 'role', 'authenticated')::text,
    true
  );

  -- The connection's workspace boundary (0089, fail-closed):
  --   NULL       unrestricted: legacy tokens with no workspace_scope;
  --   {a, b}     only those workspaces;
  --   {}         NO workspace: a per-workspace token with only the
  --              account ("*") bucket.
  -- A legacy token (p_ws_ops null) that arrives with an empty array is
  -- read as NULL, so an edge function deployed before 0089 (which sent
  -- [] for "unrestricted") keeps working during the rollout window.
  v_scope := case
    when p_ws_ops is null and coalesce(cardinality(p_workspace_ids), 0) = 0 then null
    else coalesce(p_workspace_ids, '{}'::uuid[])
  end;

  -- A change to a card someone else is working on stops here (0166).
  perform public.assert_claim_held(p_op, p_arg, v_scope, p_ws_ops);

  case p_op
    -- ── reads ────────────────────────────────────────────────────────────
    when 'list_boards' then
      return public.mcp_list_boards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_board' then
      return public.mcp_get_board(p_user_id, p_arg, v_scope, p_ws_ops);

    -- Legacy shape kept so existing agent flows don't break silently:
    -- board + lists + cards + ALL messages in one payload. Unbounded —
    -- prefer get_board + get_cards + list_board_messages.
    when 'get_board_full' then
      return public.mcp_get_board_full(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_cards' then
      return public.mcp_get_cards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_card' then
      return public.mcp_get_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_board_messages' then
      return public.mcp_list_board_messages(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_card_events' then
      return public.mcp_get_card_events(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_comments' then
      return public.mcp_list_comments(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_me' then
      return public.mcp_get_me(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_user' then
      return public.mcp_get_user(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_workspace_members' then
      return public.mcp_list_workspace_members(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_pending_invites' then
      return public.mcp_list_pending_invites(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_me' then
      return public.mcp_update_me(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── workspaces ──────────────────────────────────────────────────────
    when 'list_workspaces' then
      return public.mcp_list_workspaces(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_teams' then
      return public.mcp_list_teams(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_notifications' then
      return public.mcp_list_notifications(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_notification_read' then
      return public.mcp_mark_notification_read(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_notification_unread' then
      return public.mcp_mark_notification_unread(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_all_notifications_read' then
      return public.mcp_mark_all_notifications_read(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'search' then
      return public.mcp_search(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_board' then
      return public.mcp_create_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_board' then
      return public.mcp_rename_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_board' then
      return public.mcp_delete_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'revive_board' then
      return public.mcp_revive_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_board' then
      return public.mcp_update_board(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── lists ───────────────────────────────────────────────────────────
    when 'create_list' then
      return public.mcp_create_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_list' then
      return public.mcp_rename_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_list' then
      return public.mcp_delete_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_list' then
      return public.mcp_update_list(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── cards ───────────────────────────────────────────────────────────
    when 'create_card' then
      return public.mcp_create_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_card' then
      return public.mcp_update_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'move_card' then
      return public.mcp_move_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_card' then
      return public.mcp_delete_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'claim_card' then
      return public.mcp_claim_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'claim_next_card' then
      return public.mcp_claim_next_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'release_card' then
      return public.mcp_release_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'add_card_link' then
      return public.mcp_add_card_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_card_link' then
      return public.mcp_remove_card_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'find_cards_by_link' then
      return public.mcp_find_cards_by_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'move_list' then
      return public.mcp_move_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_card_status' then
      return public.mcp_set_card_status(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_waiting_cards' then
      return public.mcp_list_waiting_cards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'ask_on_card' then
      return public.mcp_ask_on_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'finish_card' then
      return public.mcp_finish_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_updates' then
      return public.mcp_get_updates(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'answer_card_question' then
      return public.mcp_answer_card_question(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_notes' then
      return public.mcp_get_notes(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_notes' then
      return public.mcp_set_notes(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'append_note' then
      return public.mcp_append_note(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'resolve_card' then
      return public.mcp_resolve_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'unresolve_card' then
      return public.mcp_unresolve_card(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── comments + board chat ────────────────────────────────────────────
    when 'add_comment' then
      return public.mcp_add_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'edit_comment' then
      return public.mcp_edit_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_comment' then
      return public.mcp_delete_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'post_board_message' then
      return public.mcp_post_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'edit_board_message' then
      return public.mcp_edit_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_board_message' then
      return public.mcp_delete_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_workspace' then
      return public.mcp_create_workspace(p_user_id, p_arg, v_scope, p_ws_ops, p_token_id);

    when 'invite_member' then
      return public.mcp_invite_member(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_team' then
      return public.mcp_create_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_team' then
      return public.mcp_update_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'add_team_member' then
      return public.mcp_add_team_member(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_team_member' then
      return public.mcp_remove_team_member(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── tags ─────────────────────────────────────────────────────────────
    when 'list_tags' then
      return public.mcp_list_tags(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_tag' then
      return public.mcp_create_tag(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_tag' then
      return public.mcp_rename_tag(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'merge_tags' then
      return public.mcp_merge_tags(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── mention access flow ─────────────────────────────────────────────
    when 'check_mention_access' then
      return public.mcp_check_mention_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'grant_board_access' then
      return public.mcp_grant_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'request_board_access' then
      return public.mcp_request_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'resolve_access_request' then
      return public.mcp_resolve_access_request(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── status ───────────────────────────────────────────────────────────
    when 'set_status' then
      return public.mcp_set_status(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'change_board_access' then
      return public.mcp_change_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_chat_level' then
      return public.mcp_set_chat_level(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_workspace' then
      return public.mcp_update_workspace(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_member_role' then
      return public.mcp_update_member_role(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'revoke_invite' then
      return public.mcp_revoke_invite(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_team' then
      return public.mcp_delete_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'reinstate_team' then
      return public.mcp_reinstate_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_team_member_role' then
      return public.mcp_set_team_member_role(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_work_hours' then
      return public.mcp_set_work_hours(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'save_status_preset' then
      return public.mcp_save_status_preset(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_status_preset' then
      return public.mcp_delete_status_preset(p_user_id, p_arg, v_scope, p_ws_ops);

    else
      perform public.orb_raise('VALIDATION', 'unknown op', jsonb_build_object('op', p_op));
  end case;
end;
$function$;
