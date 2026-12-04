-- 0118: database creation limits, the abuse half of card #116.
--
-- A signed-in person (and every agent connection speaking for them)
-- can create rows through three doors — the web server functions
-- (supabase.rpc under the caller's JWT), the MCP per-op functions
-- (mcp_exec impersonates the PAT user), and a direct PostgREST insert
-- wherever an RLS insert policy allows one. All three end at the same
-- table, so the narrowest mechanism that covers every path is an
-- AFTER INSERT trigger per limited table plus one counter table.
--
-- AFTER INSERT (not BEFORE) is the load-bearing choice: ON CONFLICT DO
-- NOTHING replays — a retried create with the same client_op (0107,
-- 0114, 0115) or a re-invite upsert (0099, and the web's PostgREST
-- upsert on workspace_id,email) — never fire an AFTER INSERT trigger,
-- so an idempotent replay is neither counted nor refused.
--
-- The counters are one row per (limit, subject, window bucket): the
-- upsert below takes the row lock, so two concurrent creates serialise
-- on the counter and the second one sees the incremented count — no
-- lost increments, no over-admission. A refusal raises inside the same
-- transaction, so the refused attempt (and its increment) roll back:
-- budget is only spent by rows that actually land.
--
-- Who does NOT count (each by construction, verified in 31):
--   * nobody — auth.uid() is null for seed loads, migrations, and
--     service-role maintenance, so the person subject is absent;
--   * system side effects — a board's three default lists and the
--     mention backlinks (0073) write rows the user never asked for;
--     those insert sites set the transaction-local 'orbit.rate_exempt'
--     flag (the orbit.purge / orbit.agent pattern) and the trigger
--     skips them, so an innocent description edit can never be
--     refused for "too many messages";
--   * replays — see AFTER INSERT above.
--
-- The raise is the catalogue's RATE_LIMITED (0097) with the numbers in
-- the human message and a machine-readable retry_after_ms in the
-- DETAIL json — the retry machinery already floors its backoff at that
-- value (src/lib/retry-policy.ts), and the MCP edge function already
-- renders the handle plus the human text.

-- ── 1. the limit configuration (per limit and window) ───────────────────
-- One row per (limit, window). max_count is the accepted ceiling; the
-- window is a fixed bucket aligned to the Unix epoch, so every caller
-- computes the same bucket start. The table has no RLS policies and no
-- API-role privileges: only the owner (migrations, seed, a maintainer's
-- SQL console) can change a ceiling — never a signed-in person. Local
-- and CI relax the ceilings through supabase/seed.sql (which the deploy
-- workflows never apply); hosted projects keep the values below.
create table public.rate_limits (
  limit_name  text not null,
  window_kind text not null check (window_kind in ('minute', 'hour', 'day')),
  subject_kind text not null check (subject_kind in ('person', 'workspace')),
  entity      text not null,
  max_count   int not null check (max_count > 0),
  primary key (limit_name, window_kind)
);

comment on table public.rate_limits is
  'Creation ceilings per action and window (0118, card #116): the AFTER INSERT triggers read these rows; only the schema owner can change them (docs/standards/security.md).';

insert into public.rate_limits (limit_name, window_kind, subject_kind, entity, max_count) values
  ('workspace_create',         'hour',   'person',    'workspace',  3),
  ('board_create',             'minute', 'person',    'board',      5),
  ('board_create',             'day',    'person',    'board',     30),
  ('team_create',              'minute', 'person',    'team',       5),
  ('list_create',              'minute', 'person',    'list',      20),
  ('tag_create',               'minute', 'person',    'tag',       20),
  ('card_create',              'minute', 'person',    'card',      60),
  ('comment_create',           'minute', 'person',    'comment',   60),
  ('message_create',           'minute', 'person',    'message',   60),
  ('invite_create',            'minute', 'person',    'invite',    10),
  ('invite_create_workspace',  'day',    'workspace', 'invite',    50);

-- ── 2. the counters (one row per live window bucket) ────────────────────
create table public.rate_limit_counters (
  limit_name   text not null,
  subject_id   uuid not null,
  window_kind  text not null,
  window_start timestamptz not null,
  hits         bigint not null default 0,
  primary key (limit_name, subject_id, window_kind, window_start)
);

comment on table public.rate_limit_counters is
  'Live creation-limit windows (0118): hits per subject per bucket; swept by rate_limit_take, never read by the app.';

-- The sweep (rate_limit_take) and stale-window debugging both want a
-- window_start index; the primary key cannot serve that direction.
create index rate_limit_counters_window_start
  on public.rate_limit_counters (window_start);

alter table public.rate_limits enable row level security;
alter table public.rate_limit_counters enable row level security;
-- No policies exist for either table; privileges go too (Supabase's
-- default privileges would otherwise hand anon/authenticated the
-- tables). RLS plus zero privileges is the double gate: even a future
-- accidental grant leaves the policies empty.
revoke all on public.rate_limits from public, anon, authenticated, service_role;
revoke all on public.rate_limit_counters from public, anon, authenticated, service_role;

-- ── 3. the accounting helper ─────────────────────────────────────────────
-- rate_limit_take(limit, subject): counts one creation attempt against
-- every configured window for that limit and raises RATE_LIMITED when
-- a ceiling is crossed. SECURITY: SECURITY DEFINER because the caller
-- (a trigger on a user table) runs as whoever inserted the row, and
-- the counter table must stay unreachable by every API role; the fixed
-- search_path pins every reference; execute is revoked from all API
-- roles so only the triggers (running as this function's owner) reach
-- it — a caller cannot spend someone else's budget by calling it.
create or replace function public.rate_limit_take(
  p_limit text,
  p_subject uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg   record;
  v_secs  int;
  v_start timestamptz;
  v_hits  bigint;
  v_wait  bigint;
  v_msg   text;
begin
  -- System side effects (a board's default lists, mention backlinks)
  -- are not user actions: the writer sets this transaction-local flag
  -- and nothing is counted (the orbit.purge / orbit.agent pattern).
  if coalesce(current_setting('orbit.rate_exempt', true), '') = 'on' then
    return;
  end if;

  -- Housekeeping: expired buckets are dead weight. One in two hundred
  -- calls sweeps everything older than two days (a day window needs
  -- one day of history; the extra day is headroom), so the table
  -- stays small without a cron job. Two days also keeps it away from
  -- the backdated rows the pgTAP suite uses to prove window resets.
  if random() < 0.005 then
    delete from public.rate_limit_counters
    where window_start < now() - interval '2 days';
  end if;

  -- The lock order is fixed (window_kind sorts day < hour < minute),
  -- so two of this subject's concurrent creates can never deadlock —
  -- they serialise on the counter row instead, which is the mechanism:
  -- the upsert below is the atomic read-increment-write.
  for v_cfg in
    select window_kind, subject_kind, entity, max_count
    from public.rate_limits
    where limit_name = p_limit
    order by window_kind
  loop
    v_secs := case v_cfg.window_kind
                when 'minute' then 60
                when 'hour' then 3600
                else 86400
              end;
    -- Epoch buckets, not date_trunc: the boundary is UTC midnight /
    -- top of the hour regardless of the session's timezone. The
    -- integer division floors into the current bucket.
    v_start := to_timestamp((extract(epoch from now())::bigint / v_secs) * v_secs);

    insert into public.rate_limit_counters (limit_name, subject_id, window_kind, window_start, hits)
    values (p_limit, p_subject, v_cfg.window_kind, v_start, 1)
    on conflict (limit_name, subject_id, window_kind, window_start)
    do update set hits = public.rate_limit_counters.hits + 1
    returning hits into v_hits;

    if v_hits > v_cfg.max_count then
      -- The wait is the time left in the tripped bucket, floored at a
      -- second so a refusal never promises a zero wait. The retry
      -- machinery floors its backoff at this value
      -- (src/lib/retry-policy.ts) — a queued write waits the window
      -- out instead of spinning.
      v_wait := greatest(
        1000,
        (ceil(extract(epoch from (v_start + make_interval(secs => v_secs) - now())) * 1000))::bigint
      );
      v_msg := case v_cfg.subject_kind
                 when 'workspace' then
                   format('this workspace can send up to %s %ss per %s — try again in a little while',
                          v_cfg.max_count, v_cfg.entity, v_cfg.window_kind)
                 else
                   format('you can create up to %s %ss per %s — try again in a little while',
                          v_cfg.max_count, v_cfg.entity, v_cfg.window_kind)
               end;
      perform public.orb_raise('RATE_LIMITED', v_msg, jsonb_build_object(
        'entity', v_cfg.entity,
        'limit', p_limit,
        'window', v_cfg.window_kind,
        'retry_after_ms', v_wait
      ));
    end if;
  end loop;
end;
$$;

revoke execute on function public.rate_limit_take(text, uuid) from public, anon, authenticated, service_role;

-- ── 4. the trigger functions ─────────────────────────────────────────────
-- rate_limit_person: AFTER INSERT row trigger; the limit name rides in
-- the trigger argument (create trigger … execute function
-- rate_limit_person('board_create')). SECURITY: SECURITY DEFINER so
-- the counter tables stay closed to API roles while any inserter fires
-- this; fixed search_path; execute revoked from every API role — only
-- the trigger machinery can run it. The subject is auth.uid(): the
-- person acting (web JWT or impersonated PAT), never a row column —
-- the abuser is whoever performs the insert. A null auth.uid() is
-- seed, a migration or service-role maintenance, which does not count.
create or replace function public.rate_limit_person() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    return null;
  end if;
  perform public.rate_limit_take(tg_argv[0], v_user);
  return null;
end;
$$;

revoke execute on function public.rate_limit_person() from public, anon, authenticated, service_role;

-- rate_limit_invite: the one limit with two subjects — the inviter
-- (10/minute) and the workspace they invite into (50/day, everyone's
-- invites together). SECURITY: same definer contract as
-- rate_limit_person; the workspace subject comes from the new row,
-- which RLS has already validated the caller's right to write.
create or replace function public.rate_limit_invite() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    return null;
  end if;
  perform public.rate_limit_take('invite_create', v_user);
  perform public.rate_limit_take('invite_create_workspace', new.workspace_id);
  return null;
end;
$$;

revoke execute on function public.rate_limit_invite() from public, anon, authenticated, service_role;

-- ── 5. the triggers (one per limited table) ─────────────────────────────
create trigger rate_limit_workspaces
  after insert on public.workspaces
  for each row execute function public.rate_limit_person('workspace_create');

create trigger rate_limit_boards
  after insert on public.boards
  for each row execute function public.rate_limit_person('board_create');

create trigger rate_limit_teams
  after insert on public.teams
  for each row execute function public.rate_limit_person('team_create');

create trigger rate_limit_lists
  after insert on public.lists
  for each row execute function public.rate_limit_person('list_create');

create trigger rate_limit_tags
  after insert on public.tags
  for each row execute function public.rate_limit_person('tag_create');

create trigger rate_limit_cards
  after insert on public.cards
  for each row execute function public.rate_limit_person('card_create');

create trigger rate_limit_card_comments
  after insert on public.card_comments
  for each row execute function public.rate_limit_person('comment_create');

create trigger rate_limit_board_messages
  after insert on public.board_messages
  for each row execute function public.rate_limit_person('message_create');

create trigger rate_limit_workspace_invites
  after insert on public.workspace_invites
  for each row execute function public.rate_limit_invite();

-- ── 6. mcp_create_board: latest definition 0114_offline_conflicts.sql ────
-- + the default lists ride under 'orbit.rate_exempt': they are the
-- board op's own scaffolding, not three list creations the person
-- chose, so they neither spend the list budget nor (worse) refuse the
-- board when the person had already made lists that minute. The
-- signature and grants are unchanged (0114's are restated below).
create or replace function public.mcp_create_board(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_ws uuid;
  v_name text;
  v_new_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if coalesce(nullif(p_arg->>'workspace_id', ''), '') = '' then
    select wm.workspace_id into v_ws
    from public.workspace_members wm
    where wm.user_id = p_user_id
      and public.mcp_scope_ok(p_scope, wm.workspace_id)
    order by wm.created_at
    limit 1;
  else
    v_ws := (p_arg->>'workspace_id')::uuid;
  end if;
  if v_ws is null then
    perform public.orb_raise('PRECONDITION', 'no workspace for this account', jsonb_build_object('entity', 'workspace'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'create_board', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- The workspace's board-creation policy, same rule as the web UI.
  if not (
    public.user_workspace_role(v_ws) in ('owner', 'admin')
    or (select w.board_creation from public.workspaces w where w.id = v_ws) = 'everyone'
    or ((select w.board_creation from public.workspaces w where w.id = v_ws) = 'team_admins'
        and exists (
          select 1 from public.team_members tm
          join public.teams t on t.id = tm.team_id
          where t.workspace_id = v_ws
            and tm.user_id = p_user_id
            and tm.role = 'admin'))
  ) then
    perform public.orb_raise('FORBIDDEN', 'this workspace does not allow you to create boards', jsonb_build_object('entity', 'workspace'));
  end if;
  -- The web writer's cleanText contract: a present name is trimmed and
  -- must not be empty; an ABSENT name keeps the agent default.
  v_name := case when p_arg ? 'name' then left(btrim(coalesce(p_arg->>'name', '')), 80)
                 else 'Untitled' end;
  if p_arg ? 'name' and nullif(v_name, '') is null then
    perform public.orb_raise('VALIDATION', 'Board name cannot be empty');
  end if;

  -- Idempotent create (#257): this client_op already minted a board for
  -- this user — the create is a RETRY. Answer with the existing board
  -- (its default lists rode the original call); no second board, no
  -- second 'created' event.
  if p_arg ? 'client_op' and nullif(p_arg->>'client_op', '') is not null then
    select b.id into v_new_id
    from public.boards b
    where b.client_op = (p_arg->>'client_op')::uuid
      and b.owner_id = p_user_id
    limit 1;
    if v_new_id is not null then
      return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));
    end if;
  end if;

  insert into public.boards (name, workspace_id, owner_id, description, client_op)
  values (v_name, v_ws, p_user_id,
          left(coalesce(p_arg->>'description', ''), 4000),
          -- The web's provisional-create identity stamp (0012). Agents
          -- never send one (the tool schema is additionalProperties:
          -- false).
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  -- The race the fast path cannot see: two sends of the same client_op
  -- in flight at once. The partial unique index collapses them into
  -- one row; the loser reads the winner's id back out below.
  on conflict (client_op) where client_op is not null do nothing
  returning id into v_new_id;
  if v_new_id is null then
    select b.id into v_new_id
    from public.boards b
    where b.client_op = (p_arg->>'client_op')::uuid
      and b.owner_id = p_user_id
    limit 1;
    if v_new_id is null then
      perform public.orb_raise('CONFLICT', 'that client_op is already in use');
    end if;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));
  end if;
  -- The default lists are the board's scaffolding, not three list
  -- creations by the person: exempt them from the creation limits
  -- (0118) for this insert only — the flag is transaction-local, so
  -- anything the person themselves inserts this transaction counts
  -- normally.
  perform set_config('orbit.rate_exempt', 'on', true);
  insert into public.lists (board_id, name, position)
  values (v_new_id, 'To do', 1), (v_new_id, 'In progress', 2), (v_new_id, 'Done', 3);
  perform set_config('orbit.rate_exempt', '', true);
  perform public.log_event(p_user_id, 'board.created', 'board', v_new_id, v_new_id, null,
                           jsonb_build_object('name', v_name));
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('board_id', v_new_id));

end;
$$;

revoke execute on function public.mcp_create_board(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_board(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- ── 7. log_board_mentions: latest definition 0073_board_backlink_polish.sql
-- + the backlink message rides under 'orbit.rate_exempt'. It is a
-- system-authored row (fixed template, deterministic client_op,
-- edit-access-gated), not a message the person chose to post; without
-- the flag a description edit mentioning several boards could be
-- refused for "too many messages" — and the refusal would blame the
-- edit for the side effect. Behaviour and signature unchanged.
create or replace function public.log_board_mentions(
  p_body text,
  p_where text,            -- 'chat' | 'comment' | 'description'
  p_board_id uuid,         -- the board where the mention happened
  p_card_id uuid default null,  -- the commented/host card (comments/descriptions)
  p_source_id uuid default null -- the message / comment / host card id
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_actor_name text;
  v_source_name text;
  v_card_title text;
  v_count integer := 0;
  v_target record;
  v_msg text;
  v_hash text;
  v_op uuid;
begin
  v_actor := auth.uid();
  if p_where not in ('chat', 'comment', 'description') then
    raise exception 'unknown mention source: %', p_where;
  end if;
  if v_actor is null or p_board_id is null then
    return 0;
  end if;
  if (p_where in ('comment', 'description') and p_card_id is null)
     or (p_where in ('chat', 'comment') and p_source_id is null) then
    return 0;
  end if;
  -- The anchor must be real and sit where the caller says it does.
  if p_where = 'chat' then
    if not exists (
      select 1 from public.board_messages m
      where m.id = p_source_id and m.board_id = p_board_id and m.deleted_at is null
    ) then
      return 0;
    end if;
  elsif p_where = 'comment' then
    if not exists (
      select 1 from public.card_comments cm
      where cm.id = p_source_id and cm.card_id = p_card_id and cm.deleted_at is null
    ) then
      return 0;
    end if;
  else
    if not exists (select 1 from public.cards c where c.id = p_card_id) then
      return 0;
    end if;
  end if;

  select name into v_source_name from public.boards where id = p_board_id;
  if p_card_id is not null then
    select title into v_card_title from public.cards where id = p_card_id;
  end if;
  -- The actor's display name (email prefix as the fallback) — the body
  -- names who mentioned the board, not just the chat header.
  select coalesce(nullif(p.display_name, ''), split_part(p.email, '@', 1))
    into v_actor_name
    from public.profiles p
   where p.id = v_actor;
  v_actor_name := coalesce(v_actor_name, 'someone');

  -- The backlinks are system-authored (0118): exempt from the message
  -- creation limit for this loop only. The flag wraps the whole loop —
  -- a reset between the insert and FOUND would clobber it — and is
  -- transaction-local, so the caller's own writes still count.
  perform set_config('orbit.rate_exempt', 'on', true);
  for v_target in
    select distinct b.id, b.name
    from regexp_matches(coalesce(p_body, ''),
                        '\]\(board:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
    join public.boards b on b.id = m[1]::uuid
    -- A board mentioned in its own chat is not news.
    where b.id is distinct from p_board_id
  loop
    -- Posting to a board's chat needs edit access there.
    if public.user_board_access(v_target.id) is distinct from 'edit' then
      continue;
    end if;

    -- The board label is neutral ("a board"): the renderer resolves the
    -- real name for viewers who can reach it — the name is NOT stored in
    -- the body, because every member of this board reads the raw text.
    -- The ?m/?c/?e suffixes thread the source anchor to the chip click.
    v_msg := case p_where
      when 'chat' then
        '[@' || v_actor_name || '](user:' || v_actor || ') mentioned this board in the [a board](board:' || p_board_id || '?m=' || p_source_id || ') chat'
      when 'comment' then
        '[@' || v_actor_name || '](user:' || v_actor || ') mentioned this board in a comment on [#' || coalesce(v_card_title, 'a card') || '](card:' || p_card_id || '?c=' || p_source_id || ')'
      else
        '[@' || v_actor_name || '](user:' || v_actor || ') mentioned this board in [#' || coalesce(v_card_title, 'a card') || '](card:' || p_card_id || '?e=description)'
    end;

    -- Deterministic client_op: one backlink message per (source, target)
    -- pair, however many retries or re-edits follow. ON CONFLICT is the
    -- atomic backstop on top of the exists check — concurrent callers
    -- can no longer double-post.
    v_hash := md5('board-mention:' || p_where || ':' || coalesce(p_source_id::text, '') || ':' || v_target.id::text);
    v_op := substr(v_hash, 1, 8) || '-' || substr(v_hash, 9, 4) || '-' ||
            substr(v_hash, 13, 4) || '-' || substr(v_hash, 17, 4) || '-' ||
            substr(v_hash, 21, 12);

    insert into public.board_messages (board_id, user_id, body, seq, client_op)
    values (v_target.id, v_actor, v_msg,
            public.allocate_chat_seq('board_message', v_target.id), v_op)
    on conflict (client_op) where client_op is not null do nothing;
    if found then
      v_count := v_count + 1;
    end if;
  end loop;
  perform set_config('orbit.rate_exempt', '', true);

  return v_count;
end;
$$;

revoke execute on function public.log_board_mentions(text, text, uuid, uuid, uuid) from anon;
