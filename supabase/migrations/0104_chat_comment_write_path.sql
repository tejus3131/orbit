-- 0104: single write path for chat + comments, part 3 (card #131, ADR-5).
--
-- Posting, editing and deleting comments and board messages parsed
-- mentions, checked access, logged backlinks and fanned notifications
-- out in TypeScript for the web and in SQL for MCP — and the two had
-- drifted (the web writer knew the per-person chat levels, the
-- withheld-mention report and the unchanged-body no-op; the SQL ops
-- knew none of them). This migration moves the whole write into the
-- per-op functions, one parser for every mention syntax, so both paths
-- run the same code (web: supabase.rpc under the caller's JWT;
-- mcp_caller_ok pins the acting user to the JWT subject).
--
-- New here, all of it lifted from the web writer so the cutover keeps
-- every web behaviour:
--   * parse_mentions: the ONE parser — [x](user:|team:|card:|board:|
--     tag:<uuid>) chips, [All](all:everyone) and same-board #N — with
--     the #N protections the renderer's pre-pass has (never inside a
--     [label](href) span, same lead-character rule).
--   * notify_chat_mentions: the app's whole fan-out — access-checked
--     audience (workspace members who can see the board), per-person
--     chat levels (the app's chat_prefs resolution), team
--     and @all mentions, quiet 'chat' rows for level 'all', loud
--     'mention' rows otherwise — plus the withheld report the app
--     computed but never returned: mentioned people/teams that cannot
--     see the board.
--   * add_comment/post_board_message: the client_op identity stamp,
--     the provisional card resolution, the comment.created /
--     chat.message events, body validation (non-empty, the column's
--     4000 limit — the MCP schema caps agents at 2000, so no agent
--     call changes), backlinks and notifications best-effort (L4 rule
--     5 — wrapped, warned, never fatal) — the MCP ops used to fail the
--     whole write if a backlink faulted.
--   * edit_comment/edit_board_message: the unchanged-body no-op (no
--     edit marker, no backlinks for a save that changed nothing).
-- Deletes already share the role-scoped delete_comment /
-- delete_board_message RPCs on both paths — unchanged.
--
-- Every recreated function is rebuilt from its LATEST definition
-- (0097_error_catalogue.sql); errors go through public.orb_raise. The
-- per-op returns carry "notifications" (the loud rows just inserted,
-- for the web push fan-out — the edge function only serialises "data",
-- so agents never see the key) and the data payload grows the shared
-- {message, delivered_mentions, withheld_mentions} shape.

-- ── the ONE mention parser ────────────────────────────────────────────────
-- Every mention syntax in one place. kind: 'user' | 'team' | 'all' |
-- 'card' | 'board' | 'tag' | 'number'. The chip regexes are
-- label-agnostic ([x](user:…) — the delivery semantics the app and
-- the MCP ops both used); #N carries the renderer's protections (it
-- must not fire inside a [label](href) span, and the same
-- lead-character rule as the linkify pre-pass).
create or replace function public.parse_mentions(p_body text)
returns table (kind text, ref uuid, num bigint, raw text)
language sql
stable
set search_path to 'public'
as $$
  -- People chips: [Mia](user:<uuid>) — one row per occurrence.
  select 'user', (m[1])::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''),
                      '\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  union all
  -- Team chips: [Platform](team:<uuid>).
  select 'team', (m[1])::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''),
                      '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  union all
  -- The @all broadcast: [All](all:everyone), any label, any case.
  select 'all', null::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''), '\]\(all:everyone\)', 'gi') as m
  union all
  -- Card citations: [#Title](card:<uuid>).
  select 'card', (m[1])::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''),
                      '\]\(card:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  union all
  -- Board citations: [a board](board:<uuid>).
  select 'board', (m[1])::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''),
                      '\]\(board:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  union all
  -- Tag chips: [bug](tag:<uuid>).
  select 'tag', (m[1])::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''),
                      '\]\(tag:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  union all
  -- Same-board #N references (plain text — the renderer's pre-pass
  -- linkifies at display time). The same two protections as the
  -- pre-pass: never inside an existing [label](href) span, and the
  -- lead character may not be /, a word char or & (no URLs, no code).
  select 'number', null::uuid, (m[2])::bigint, m[0]
  from regexp_matches(
         regexp_replace(coalesce(p_body, ''), '\[[^\]\n]*\]\([^)\n]*\)', '', 'g'),
         '(^|[^/\w&])#([0-9]+)', 'g') as m
$$;

revoke execute on function public.parse_mentions(text) from public, anon;
grant  execute on function public.parse_mentions(text) to authenticated, service_role;

-- ── the chat/comment mention fan-out (the app's notifyChatActivity) ───────
-- Loud 'mention' rows for direct + team + @all targets, quiet 'chat'
-- rows for level-'all' subscribers, nothing for 'none'. The audience is
-- the workspace's members who can see the board (the app's
-- filterInaccessible, inverted); levels are read from chat_prefs —
-- readable by any signed-in user (0025, levels only) — so a saved pref
-- always wins, exactly as the app's chatLevelFor resolved it.
-- Returns the loud rows as jsonb descriptors for the web push fan-out
-- plus the withheld report: mentioned people/teams that cannot be
-- notified. Best effort by contract — the caller wraps the call.
create or replace function public.notify_chat_mentions(
  p_actor_id uuid,
  p_board_id uuid,
  p_card_id uuid,          -- null: board chat; set: a card's comments
  p_body text,
  p_followers uuid[] default '{}'::uuid[]   -- card creator + assignees
) returns jsonb
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  v_all     boolean;
  v_targets uuid[];
  v_quiet   uuid[];
  v_ws      uuid;
  v_rows    jsonb;
begin
  -- Callable through PostgREST like the ops that use it, so it pins
  -- the actor to the JWT subject the same way (ADR-5).
  if not public.mcp_caller_ok(p_actor_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;

  select b.workspace_id into v_ws from public.boards b where b.id = p_board_id;
  if v_ws is null then
    return jsonb_build_object('loud', '[]'::jsonb,
                               'withheld_users', '[]'::jsonb,
                               'withheld_teams', '[]'::jsonb);
  end if;

  v_all := exists (select 1 from public.parse_mentions(p_body) pm where pm.kind = 'all');

  -- The audience (a pure read — WITH is safe on the read side):
  -- workspace members who can see the board, minus the author. The loud
  -- and quiet target sets are resolved in ONE statement (a WITH is
  -- scoped to a single query).
  with
    mentioned as (
      select distinct ref from public.parse_mentions(p_body) pm where pm.kind = 'user'
    ),
    mentioned_teams as (
      select distinct ref from public.parse_mentions(p_body) pm where pm.kind = 'team'
    ),
    audience as (
      select wm.user_id as uid
      from public.workspace_members wm
      where wm.workspace_id = v_ws
        and wm.user_id is distinct from p_actor_id
        and (
          exists (select 1 from public.board_access ba
                  where ba.board_id = p_board_id and ba.user_id = wm.user_id)
          or exists (select 1 from public.boards b
                     where b.id = p_board_id and b.owner_id = wm.user_id)
          or wm.role in ('owner', 'admin')
          or exists (select 1 from public.team_members tm
                     join public.board_team_access bta on bta.team_id = tm.team_id
                     where bta.board_id = p_board_id and tm.user_id = wm.user_id)
        )
    ),
    resolved as (
      select a.uid,
             exists (select 1 from mentioned m where m.ref = a.uid) as is_direct,
             exists (select 1 from public.team_members tm
                     join mentioned_teams mt on mt.ref = tm.team_id
                     where tm.user_id = a.uid) as is_team,
             -- The level (the app's chatLevelFor: prefs readable by any
             -- signed-in user, 0025 — a saved pref always wins; the
             -- default rides follower status).
             coalesce((select cp.level from public.chat_prefs cp
                       where cp.user_id = a.uid
                         and cp.scope_type = (case when p_card_id is null then 'board' else 'card' end)
                         and cp.scope_id = coalesce(p_card_id, p_board_id)),
                      case when a.uid = any (coalesce(p_followers, '{}'::uuid[]))
                           then 'all' else 'mentions_team' end) as level
      from audience a
    )
  select coalesce(array_agg(r.uid order by r.uid) filter (where r.level <> 'none'
                     and (r.is_direct or v_all or (r.is_team and r.level in ('mentions_team', 'all')))),
                 '{}'::uuid[]),
         coalesce(array_agg(r.uid order by r.uid) filter (where r.level = 'all'
                     and not (r.is_direct or v_all or r.is_team)),
                 '{}'::uuid[])
  into v_targets, v_quiet
  from resolved r;

  -- The loud rows: a PLAIN insert-select over the resolved targets —
  -- never a data-modifying CTE (an INSERT inside a CTE fails the
  -- notifications RLS WITH CHECK, which reads the caller's JWT).
  if array_length(v_targets, 1) > 0 then
    insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
    select distinct on (t) t, 'mention', p_card_id, p_board_id, p_actor_id,
           left(coalesce(p_body, ''), 200)
    from unnest(v_targets) as t;
  end if;
  -- The quiet rows (the inbox's chat section — never pushed).
  if array_length(v_quiet, 1) > 0 then
    insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
    select distinct on (t) t, 'chat', p_card_id, p_board_id, p_actor_id,
           left(coalesce(p_body, ''), 200)
    from unnest(v_quiet) as t;
  end if;

  -- The withheld report: mentioned people who cannot see the board,
  -- and mentioned teams with no accessible member at all.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.ref, 'name',
             coalesce(nullif(pr.display_name, ''), split_part(pr.email, '@', 1), 'someone'))
           order by x.ref), '[]'::jsonb)
  into v_rows
  from (select distinct ref from public.parse_mentions(p_body) pm
        where pm.kind = 'user' and ref is distinct from p_actor_id) x
  left join public.profiles pr on pr.id = x.ref
  where not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws
      and wm.user_id = x.ref
      and (
        exists (select 1 from public.board_access ba
                where ba.board_id = p_board_id and ba.user_id = x.ref)
        or exists (select 1 from public.boards b
                   where b.id = p_board_id and b.owner_id = x.ref)
        or wm.role in ('owner', 'admin')
        or exists (select 1 from public.team_members tm
                   join public.board_team_access bta on bta.team_id = tm.team_id
                   where bta.board_id = p_board_id and tm.user_id = x.ref)
      ));

  return jsonb_build_object(
    'loud', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'body', left(coalesce(p_body, ''), 200))
             order by t)
      from unnest(v_targets) as t), '[]'::jsonb),
    'withheld_users', v_rows,
    'withheld_teams', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.ref, 'name', coalesce(te.name, 'a team')) order by x.ref)
      from (select distinct ref from public.parse_mentions(p_body) pm
            where pm.kind = 'team') x
      left join public.teams te on te.id = x.ref
      -- A team is withheld when NO member of it can see the board.
      where not exists (
        select 1 from public.team_members tm
        join public.workspace_members wm
          on wm.user_id = tm.user_id and wm.workspace_id = v_ws
        where tm.team_id = x.ref
          and (
            exists (select 1 from public.board_access ba
                    where ba.board_id = p_board_id and ba.user_id = tm.user_id)
            or exists (select 1 from public.boards b
                       where b.id = p_board_id and b.owner_id = tm.user_id)
            or wm.role in ('owner', 'admin')
            or exists (select 1 from public.board_team_access bta
                       join public.team_members tm2 on tm2.team_id = bta.team_id
                       where bta.board_id = p_board_id and tm2.user_id = tm.user_id)
          )
      )
    ), '[]'::jsonb));

end;
$$;

revoke execute on function public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[]) from public, anon;
grant  execute on function public.notify_chat_mentions(uuid, uuid, uuid, text, uuid[]) to authenticated, service_role;

-- ── mcp_add_comment: latest definition 0097_error_catalogue.sql ────────────
-- + the web writer's behaviours: the provisional card resolution, the
-- client_op stamp, the comment.created event, per-level notifications
-- with the withheld report, and best-effort wrapping.
create or replace function public.mcp_add_comment(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_card_id  uuid;
  v_board_id uuid;
  v_ws       uuid;
  v_new_id   uuid;
  v_created  timestamptz;
  v_author   text;
  v_avatar   text;
  v_followers uuid[];
  v_push     jsonb := '[]'::jsonb;
  v_mention  jsonb;
  v_withheld jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The body contract the app's cleanText enforced: non-empty, at the
  -- column's limit (the MCP schema already caps agents at 2000).
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Comment cannot be empty', jsonb_build_object('entity', 'comment'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- The card may still be known by its provisional (temp) id — the
  -- durable row carries the same client_op. RLS gates the fallback.
  if not exists (select 1 from public.cards c where c.id = v_card_id)
     and p_arg ? 'card_client_op' then
    select c.id into v_card_id
    from public.cards c
    where c.client_op = (p_arg->>'card_client_op')::uuid
    limit 1;
  end if;
  select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'add_comment', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Server-assigned send order: parallel posters serialize on the
  -- per-card chat_seq counter, and the allocation rides this call's
  -- transaction (a failed insert rolls the sequence back with it).
  insert into public.card_comments (card_id, user_id, body, seq, client_op)
  values (v_card_id, p_user_id, left(p_arg->>'body', 4000),
          public.allocate_chat_seq('card_comment', v_card_id),
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  returning id, created_at into v_new_id, v_created;
  -- The trail row the web writer logged (entity = the comment itself).
  perform public.log_event(p_user_id, 'comment.created', 'comment', v_new_id, v_board_id, null,
          jsonb_build_object('card_id', v_card_id));
  -- Notifications by each person's CARD level: mentions stay loud; the
  -- card's followers (creator + assignees) default to 'all' — quiet
  -- chat rows. Best effort: a notification failure never loses the
  -- comment (L4 rule 5).
  begin
    select coalesce(array_agg(f.uid), '{}'::uuid[]) into v_followers
    from (
      select c.created_by as uid from public.cards c where c.id = v_card_id
      union
      select a.user_id from public.card_assignees a where a.card_id = v_card_id
    ) f
    where f.uid is not null;
    v_mention := public.notify_chat_mentions(p_user_id, v_board_id, v_card_id,
                                            left(p_arg->>'body', 4000), v_followers);
    v_push := v_push || coalesce(v_mention->'loud', '[]'::jsonb);
  exception when others then
    raise warning 'add_comment mention notifications failed: %', sqlerrm;
    v_mention := jsonb_build_object('loud', '[]'::jsonb,
                                    'withheld_users', '[]'::jsonb,
                                    'withheld_teams', '[]'::jsonb);
  end;
  v_withheld := jsonb_build_object(
    'users', coalesce(v_mention->'withheld_users', '[]'::jsonb),
    'teams', coalesce(v_mention->'withheld_teams', '[]'::jsonb));
  -- Mention backlinks: cards cited in the comment get a 'mentioned' row
  -- in their own trail; boards cited get a message in their own chat.
  -- Best effort in the app — failures never broke the comment.
  begin
    perform public.log_card_mentions(p_arg->>'body', 'comment', v_board_id, v_card_id, v_new_id);
    perform public.log_board_mentions(p_arg->>'body', 'comment', v_board_id, v_card_id, v_new_id);
  exception when others then
    raise warning 'add_comment backlinks failed: %', sqlerrm;
  end;
  -- The minted row (the web relay's instant add): author identity rides
  -- the result, so the wrapper stays one RPC.
  select coalesce(nullif(pr.display_name, ''), 'Someone'),
         coalesce(pr.avatar_url, '')
  into v_author, v_avatar
  from public.card_comments cm
  left join public.profiles pr on pr.id = cm.user_id
  where cm.id = v_new_id;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'comment_id', v_new_id,
      'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                    'author_id', p_user_id, 'author_name', v_author,
                                    'avatar_url', nullif(v_avatar, '')),
      'delivered_mentions', coalesce((
        select jsonb_agg(distinct t->>'user_id' order by (t->>'user_id'))
        from jsonb_array_elements(coalesce(v_mention->'loud', '[]'::jsonb)) t), '[]'::jsonb),
      'withheld_mentions', v_withheld),
    -- The loud rows this op just inserted (web push fan-out; the edge
    -- function only serialises "data", so agents never see this).
    'notifications', v_push);

end;
$$;

-- ── mcp_edit_comment: latest definition 0097_error_catalogue.sql ───────────
-- + the web writer's unchanged-body no-op (no edit marker, no
-- backlinks for a save that changed nothing) and best-effort wrapping.
create or replace function public.mcp_edit_comment(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_body     text;
  v_card_id  uuid;
  v_board_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Comment cannot be empty', jsonb_build_object('entity', 'comment'));
  end if;
  -- Editing is the author's alone (RLS, 0057); deletes are the
  -- role-scoped path, not edits.
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  select cm.body, cm.card_id, c.board_id
  into v_body, v_card_id, v_board_id
  from public.card_comments cm
  join public.cards c on c.id = cm.card_id
  where cm.id = (p_arg->>'comment_id')::uuid and cm.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'edit_comment', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- An unchanged body is a no-op — no edit marker for a save that
  -- didn't change anything (the app's rule).
  if v_body is distinct from left(p_arg->>'body', 4000) then
    update public.card_comments
    set body = left(p_arg->>'body', 4000), edited_at = now()
    where id = (p_arg->>'comment_id')::uuid and deleted_at is null;
    if not found then
      perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
    end if;
    -- The EDIT writes backlinks too: a citation added by editing a
    -- comment is a live chip — its trail row and board message must
    -- exist behind it (idempotent on the source anchor). Best effort.
    begin
      perform public.log_card_mentions(left(p_arg->>'body', 4000), 'comment', v_board_id, v_card_id,
              (p_arg->>'comment_id')::uuid);
      perform public.log_board_mentions(left(p_arg->>'body', 4000), 'comment', v_board_id, v_card_id,
              (p_arg->>'comment_id')::uuid);
    exception when others then
      raise warning 'edit_comment backlinks failed: %', sqlerrm;
    end;
  end if;
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('comment_id', (p_arg->>'comment_id')::uuid,
                       'edited', v_body is distinct from left(p_arg->>'body', 4000)));

end;
$$;

-- ── mcp_post_board_message: latest definition 0097_error_catalogue.sql ────
-- + the web writer's behaviours: the client_op stamp, the
-- chat.message event, per-level notifications with the withheld
-- report, and best-effort wrapping.
create or replace function public.mcp_post_board_message(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_board_id uuid;
  v_ws       uuid;
  v_new_id   uuid;
  v_created  timestamptz;
  v_author   text;
  v_avatar   text;
  v_push     jsonb := '[]'::jsonb;
  v_mention  jsonb;
  v_withheld jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Message cannot be empty', jsonb_build_object('entity', 'message'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board_id;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'post_board_message', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  -- Board chat needs edit access (card comments are open to viewers).
  if public.user_board_access(v_board_id) = 'view' then
    perform public.orb_raise('READ_ONLY', 'Board chat: read-only — you only have VIEW access to this board. Card comments still work; posting to the board chat does not.', jsonb_build_object('entity', 'board'));
  end if;
  -- Server-assigned send order, riding this call's transaction.
  insert into public.board_messages (board_id, user_id, body, seq, client_op)
  values (v_board_id, p_user_id, left(p_arg->>'body', 4000),
          public.allocate_chat_seq('board_message', v_board_id),
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  returning id, created_at into v_new_id, v_created;
  -- The trail row the web writer logged (entity = the message itself).
  perform public.log_event(p_user_id, 'chat.message', 'message', v_new_id, v_board_id, null,
          '{}'::jsonb);
  -- Notifications by each person's board-chat level: mentions stay
  -- loud, 'all' subscribers get quiet chat rows. Best effort.
  begin
    v_mention := public.notify_chat_mentions(p_user_id, v_board_id, null,
                                            left(p_arg->>'body', 4000), '{}'::uuid[]);
    v_push := v_push || coalesce(v_mention->'loud', '[]'::jsonb);
  exception when others then
    raise warning 'post_board_message mention notifications failed: %', sqlerrm;
    v_mention := jsonb_build_object('loud', '[]'::jsonb,
                                    'withheld_users', '[]'::jsonb,
                                    'withheld_teams', '[]'::jsonb);
  end;
  v_withheld := jsonb_build_object(
    'users', coalesce(v_mention->'withheld_users', '[]'::jsonb),
    'teams', coalesce(v_mention->'withheld_teams', '[]'::jsonb));
  -- Mention backlinks: cards cited in the message get a row in their
  -- own trail; boards cited get a message in their own chat. Best
  -- effort — never blocks the message.
  begin
    perform public.log_card_mentions(p_arg->>'body', 'chat', v_board_id, null, v_new_id);
    perform public.log_board_mentions(p_arg->>'body', 'chat', v_board_id, null, v_new_id);
  exception when others then
    raise warning 'post_board_message backlinks failed: %', sqlerrm;
  end;
  -- The minted row (the web relay's instant add).
  select coalesce(nullif(pr.display_name, ''), 'Someone'),
         coalesce(pr.avatar_url, '')
  into v_author, v_avatar
  from public.board_messages m
  left join public.profiles pr on pr.id = m.user_id
  where m.id = v_new_id;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'message_id', v_new_id,
      'message', jsonb_build_object('id', v_new_id, 'created_at', v_created,
                                    'author_id', p_user_id, 'author_name', v_author,
                                    'avatar_url', nullif(v_avatar, '')),
      'delivered_mentions', coalesce((
        select jsonb_agg(distinct t->>'user_id' order by (t->>'user_id'))
        from jsonb_array_elements(coalesce(v_mention->'loud', '[]'::jsonb)) t), '[]'::jsonb),
      'withheld_mentions', v_withheld),
    'notifications', v_push);

end;
$$;

-- ── mcp_edit_board_message: latest definition 0097_error_catalogue.sql ────
-- + the web writer's unchanged-body no-op and best-effort wrapping.
create or replace function public.mcp_edit_board_message(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_body     text;
  v_board_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if nullif(btrim(coalesce(p_arg->>'body', '')), '') is null then
    perform public.orb_raise('VALIDATION', 'Message cannot be empty', jsonb_build_object('entity', 'message'));
  end if;
  -- Editing is the author's alone (RLS, 0057); deletes are the
  -- role-scoped path, not edits.
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  select m.body, m.board_id into v_body, v_board_id
  from public.board_messages m
  where m.id = (p_arg->>'message_id')::uuid and m.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'edit_board_message', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- An unchanged body is a no-op — no edit marker for a save that
  -- didn't change anything (the app's rule).
  if v_body is distinct from left(p_arg->>'body', 4000) then
    update public.board_messages
    set body = left(p_arg->>'body', 4000), edited_at = now()
    where id = (p_arg->>'message_id')::uuid and deleted_at is null;
    if not found then
      perform public.orb_raise('NOT_FOUND', 'message not found or no access', jsonb_build_object('entity', 'message'));
    end if;
    -- The EDIT writes backlinks too (idempotent on the source anchor).
    -- Best effort.
    begin
      perform public.log_card_mentions(left(p_arg->>'body', 4000), 'chat', v_board_id, null,
              (p_arg->>'message_id')::uuid);
      perform public.log_board_mentions(left(p_arg->>'body', 4000), 'chat', v_board_id, null,
              (p_arg->>'message_id')::uuid);
    exception when others then
      raise warning 'edit_board_message backlinks failed: %', sqlerrm;
    end;
  end if;
  return jsonb_build_object('ok', true, 'data',
    jsonb_build_object('message_id', (p_arg->>'message_id')::uuid,
                       'edited', v_body is distinct from left(p_arg->>'body', 4000)));

end;
$$;

-- Grants: the signatures are unchanged (0084 set these), restated so the
-- web path's legality never depends on an old migration's loop.
revoke execute on function public.mcp_add_comment(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_add_comment(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_edit_comment(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_edit_comment(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_post_board_message(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_post_board_message(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
revoke execute on function public.mcp_edit_board_message(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_edit_board_message(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
