-- 31: database creation limits (card #116, migration 0118).
--
-- Every per-person creation ceiling enforced by the AFTER INSERT
-- triggers: the N+1th create in a window raises the catalogue's
-- RATE_LIMITED (with a retry_after_ms the retry machinery floors its
-- backoff at), a fresh window lets the same create through, and the
-- routes that must NOT count — idempotent replays, re-invite upserts,
-- system side effects (a board's default lists, mention backlinks),
-- and writes with no acting person (seed, service-role maintenance) —
-- stay free. The limits config is closed to every API role, which is
-- what makes the seed's relaxation (local + CI only, never a hosted
-- project) unreachable for a signed-in person; the last section runs
-- the seed's own statement and shows it working.
--
-- The seed relaxed every ceiling for the other suites; this file runs
-- inside its own transaction, so it pins the REAL numbers here and the
-- relaxation is back for everyone else after the rollback.
begin;
create extension if not exists pgtap with schema extensions;

-- ── fixtures (supabase/seed.sql) ──────────────────────────────────────────
create temp table ids on commit drop as select
  '5eed0000-0000-4000-8000-000000000001'::uuid as olivia,   -- owner of workspace A
  '5eed0000-0000-4000-8000-000000000002'::uuid as adam,     -- admin of workspace A
  '5eed0000-0000-4000-8000-000000000003'::uuid as mia,      -- member of A, edit on Roadmap
  '5eed0000-0000-4000-8001-00000000000a'::uuid as ws_a,
  '5eed0000-0000-4000-8003-000000000001'::uuid as roadmap,  -- Mia: edit
  '5eed0000-0000-4000-8003-000000000002'::uuid as platform, -- Mia: edit via the Platform team
  '5eed0000-0000-4000-8004-000000000011'::uuid as backlog;  -- Roadmap's first list

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write (PostgREST: role authenticated under the caller's
-- JWT), driven exactly like 17_board_write_path.test.sql drives it.
-- p_arg is built by the caller (the base role), so no pg_temp read
-- ever happens under the switched role.
create function pg_temp.web(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute format('select public.%I(%L, %L)', p_op, p_user, p_arg::text) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- The MCP write, the way the edge function makes it: service_role ->
-- mcp_exec, which impersonates the PAT user before dispatch.
create function pg_temp.mcp(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('role', 'service_role', true);
  begin
    select public.mcp_exec(p_user, p_op, p_arg) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- Run one SQL statement AS a user (their JWT, role authenticated) and
-- report the outcome: 'ok' or the SQLSTATE that stopped it. The caller
-- bakes every id literal into p_sql first (format + %L): the temp
-- fixture tables belong to the base role, and a SET ROLE'd user cannot
-- read them.
create function pg_temp.as_user(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_state text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
    v_state := 'ok';
  exception when others then
    v_state := sqlstate;
  end;
  perform set_config('role', v_role, true);
  return v_state;
end $$;

-- Run one web op AS a user and report whether it was the catalogue's
-- RATE_LIMITED for the expected window: 'ok', 'rate_limited', or
-- 'wrong:<sqlstate>:<message>' for anything else (a guard raise, a
-- plain error — the verdict names it). The retry_after_ms floor is
-- part of the contract: the raise must carry a real wait.
create function pg_temp.web_verdict(p_user uuid, p_op text, p_arg jsonb, p_window text) returns text
language plpgsql as $$
declare
  v_detail text;
  v_json jsonb;
  v_message text;
begin
  begin
    perform pg_temp.web(p_user, p_op, p_arg);
  exception when others then
    get stacked diagnostics v_detail = PG_EXCEPTION_DETAIL, v_message = MESSAGE_TEXT;
    -- Only a catalogue raise carries a JSON DETAIL; parse nothing else
    -- (a constraint violation's DETAIL is plain text).
    if sqlstate = 'P0001' and v_message = 'ORB_RATE_LIMITED' then
      v_json := coalesce(v_detail, '{}')::jsonb;
      if v_json->>'code' = 'RATE_LIMITED'
         and v_json->>'window' = p_window
         and coalesce((v_json->>'retry_after_ms')::bigint, 0) >= 1000 then
        return 'rate_limited';
      end if;
    end if;
    return 'wrong:' || sqlstate || ':' || coalesce(v_message, '?');
  end;
  return 'ok';
end $$;

-- The same verdict for one SQL statement AS a user (the direct
-- PostgREST insert path).
create function pg_temp.user_verdict(p_user uuid, p_sql text, p_window text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_detail text;
  v_json jsonb;
  v_message text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_detail = PG_EXCEPTION_DETAIL, v_message = MESSAGE_TEXT;
    perform set_config('role', v_role, true);
    -- Only a catalogue raise carries a JSON DETAIL; parse nothing else
    -- (a constraint violation's DETAIL is plain text).
    if sqlstate = 'P0001' and v_message = 'ORB_RATE_LIMITED' then
      v_json := coalesce(v_detail, '{}')::jsonb;
      if v_json->>'code' = 'RATE_LIMITED'
         and v_json->>'window' = p_window
         and coalesce((v_json->>'retry_after_ms')::bigint, 0) >= 1000 then
        return 'rate_limited';
      end if;
    end if;
    return 'wrong:' || sqlstate || ':' || coalesce(v_message, '?');
  end;
  perform set_config('role', v_role, true);
  return 'ok';
end $$;

-- Capture a raise the way 11_error_catalogue.test.sql does.
create function pg_temp.orb(p_query text) returns jsonb
language plpgsql as $$
declare
  v_message  text;
  v_detail   text;
  v_sqlstate text;
begin
  execute p_query;
  return jsonb_build_object('ok', true);
exception when others then
  get stacked diagnostics
    v_message  = MESSAGE_TEXT,
    v_detail   = PG_EXCEPTION_DETAIL,
    v_sqlstate = RETURNED_SQLSTATE;
  return jsonb_build_object(
    'ok', false,
    'sqlstate', v_sqlstate,
    'message', v_message,
    'detail', coalesce(v_detail, '{}')::jsonb);
end $$;

-- The hits one subject has in a limit's live window (0 when absent).
create function pg_temp.hits(p_limit text, p_subject uuid) returns bigint
language sql as $$
  select coalesce(sum(hits), 0) from public.rate_limit_counters
  where limit_name = p_limit and subject_id = p_subject
$$;

select plan(57);

-- ── 1. the config is closed to signed-in people ──────────────────────────
select is(pg_temp.as_user((select olivia from ids),
          $$update public.rate_limits set max_count = 99$$),
          '42501', 'a signed-in person cannot change a ceiling (update)');
select is(pg_temp.as_user((select olivia from ids),
          $$select count(*) from public.rate_limits$$),
          '42501', 'a signed-in person cannot read the limits config');
select is(pg_temp.as_user((select olivia from ids),
          $$delete from public.rate_limit_counters$$),
          '42501', 'a signed-in person cannot touch the counters');

-- This suite runs against the seeded (relaxed) stack: pin the REAL
-- ceilings for its own transaction — the rollback restores the
-- relaxation for every other suite. The CASE keeps every other row
-- (0120's request limits) as it is: this suite pins the creation
-- ceilings only, and a NULL branch would abort the run on the
-- not-null constraint.
update public.rate_limits set max_count = case limit_name || ':' || window_kind
  when 'workspace_create:hour' then 3
  when 'board_create:minute' then 5
  when 'board_create:day' then 30
  when 'team_create:minute' then 5
  when 'list_create:minute' then 20
  when 'tag_create:minute' then 20
  when 'card_create:minute' then 60
  when 'comment_create:minute' then 60
  when 'message_create:minute' then 60
  when 'invite_create:minute' then 10
  when 'invite_create_workspace:day' then 50
  else max_count
end;
select is(
  (select count(*) from public.rate_limits
   where max_count = 1000000 and subject_kind in ('person', 'workspace')), 0::bigint,
  'the real creation ceilings are pinned for this transaction');

-- ── 2. workspaces: 3 per hour per person ──────────────────────────────────
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_workspace',
                       jsonb_build_object('name', 'Ws one'))
  $w$, 'workspace 1 of 3 in the hour lands');
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_workspace',
                       jsonb_build_object('name', 'Ws two'))
  $w$, 'workspace 2 of 3 in the hour lands');
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_workspace',
                       jsonb_build_object('name', 'Ws three'))
  $w$, 'workspace 3 of 3 in the hour lands');
select is(pg_temp.web_verdict((select olivia from ids), 'mcp_create_workspace',
                              jsonb_build_object('name', 'Ws four'), 'hour'),
          'rate_limited',
          'the 4th workspace in the hour: RATE_LIMITED, hour window, a retry wait');
select is((pg_temp.orb($o$
      select pg_temp.web((select olivia from ids), 'mcp_create_workspace',
                         jsonb_build_object('name', 'Ws four'))
    $o$) -> 'detail' ->> 'message') like '%3 workspaces per hour%',
          true, 'the refusal names the ceiling in plain words');
select is(pg_temp.hits('workspace_create', (select olivia from ids)), 3::bigint,
          'the refused 4th attempt spent no budget (its increment rolled back)');
update public.rate_limit_counters
  set window_start = window_start - interval '1 hour'
  where limit_name = 'workspace_create';
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_workspace',
                       jsonb_build_object('name', 'Ws after the hour'))
  $w$, 'a fresh hour window lets the same create through');

-- ── 3. boards: 5 per minute and 30 per day, web and MCP together ───────────
delete from public.rate_limit_counters;
select lives_ok($m$
    select pg_temp.mcp((select olivia from ids), 'create_board',
                       jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'MCP board'))
  $m$, 'an MCP board create lands (the MCP path counts)');
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_board',
                       jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'Web board'))
  $w$, 'a web board create lands (web and MCP share one budget)');
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_board',
                       jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'Web board'))
  $w$, 'board 3 of 5 in the minute lands');
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_board',
                       jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'Web board'))
  $w$, 'board 4 of 5 in the minute lands');
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_board',
                       jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'Web board'))
  $w$, 'board 5 of 5 in the minute lands');
select is(pg_temp.hits('list_create', (select olivia from ids)), 0::bigint,
          'the boards'' default lists never spend list budget (orbit.rate_exempt)');
select is(pg_temp.web_verdict((select olivia from ids), 'mcp_create_board',
                              jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'One too many'), 'minute'),
          'rate_limited',
          'the 6th board in the minute: RATE_LIMITED, minute window, a retry wait');
select is((pg_temp.orb($o$
      select pg_temp.web((select olivia from ids), 'mcp_create_board',
                         jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'One too many'))
    $o$) -> 'detail' ->> 'message') like '%5 boards per minute%',
          true, 'the minute refusal names the ceiling in plain words');
update public.rate_limit_counters
  set window_start = window_start - interval '1 minute'
  where limit_name = 'board_create' and window_kind = 'minute';
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_board',
                       jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'Minute rolled'))
  $w$, 'a fresh minute window lets the same create through');
delete from public.rate_limit_counters where limit_name = 'board_create' and window_kind = 'minute';
update public.rate_limit_counters
  set hits = 30
  where limit_name = 'board_create' and window_kind = 'day'
    and subject_id = (select olivia from ids);
select is(pg_temp.web_verdict((select olivia from ids), 'mcp_create_board',
                              jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'Day 31'), 'day'),
          'rate_limited',
          'the 31st board of the day: RATE_LIMITED, day window, a retry wait');
update public.rate_limit_counters
  set window_start = window_start - interval '1 day'
  where limit_name = 'board_create' and window_kind = 'day';
select lives_ok($w$
    select pg_temp.web((select olivia from ids), 'mcp_create_board',
                       jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'Day rolled'))
  $w$, 'a fresh day window lets the same create through');

-- ── 4. teams: 5 per minute per person ─────────────────────────────────────
delete from public.rate_limit_counters;
select lives_ok($t$
    do $d$
    begin
      for i in 1..5 loop
        perform pg_temp.web((select adam from ids), 'mcp_create_team',
                            jsonb_build_object('workspace_id', (select ws_a from ids)::text,
                                               'name', 'Team ' || i));
      end loop;
    end
    $d$
  $t$, 'five teams in the minute land');
select is(pg_temp.web_verdict((select adam from ids), 'mcp_create_team',
                              jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'Team six'), 'minute'),
          'rate_limited',
          'the 6th team in the minute: RATE_LIMITED, minute window, a retry wait');
update public.rate_limit_counters
  set window_start = window_start - interval '1 minute'
  where limit_name = 'team_create';
select lives_ok($w$
    select pg_temp.web((select adam from ids), 'mcp_create_team',
                       jsonb_build_object('workspace_id', (select ws_a from ids)::text, 'name', 'Team after'))
  $w$, 'a fresh minute window lets the same create through');

-- ── 5. lists: 20 per minute — the direct PostgREST insert path ────────────
delete from public.rate_limit_counters;
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.lists (board_id, name, position)
            select %L, 'Direct list ' || g, g::float8
            from generate_series(1, 20) g$s$,
          (select roadmap from ids))),
          'ok', '20 direct list inserts in the minute land');
select is(pg_temp.user_verdict((select mia from ids), format(
          $s$insert into public.lists (board_id, name, position)
            values (%L, 'Direct list 21', 21)$s$,
          (select roadmap from ids)), 'minute'),
          'rate_limited',
          'the 21st direct list insert: RATE_LIMITED — direct API writes are covered');
update public.rate_limit_counters
  set window_start = window_start - interval '1 minute'
  where limit_name = 'list_create';
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.lists (board_id, name, position)
            values (%L, 'Direct list after the minute', 22)$s$,
          (select roadmap from ids))),
          'ok', 'a fresh minute window lets the same insert through');

-- ── 6. tags: 20 per minute — also the direct insert path ──────────────────
delete from public.rate_limit_counters;
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.tags (workspace_id, name)
            select %L, 'rl-tag-' || lpad(g::text, 2, '0')
            from generate_series(1, 20) g$s$,
          (select ws_a from ids))),
          'ok', '20 direct tag inserts in the minute land');
select is(pg_temp.user_verdict((select mia from ids), format(
          $s$insert into public.tags (workspace_id, name)
            values (%L, 'rl-tag-21')$s$,
          (select ws_a from ids)), 'minute'),
          'rate_limited',
          'the 21st direct tag insert: RATE_LIMITED');
update public.rate_limit_counters
  set window_start = window_start - interval '1 minute'
  where limit_name = 'tag_create';
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.tags (workspace_id, name)
            values (%L, 'rl-tag-after')$s$,
          (select ws_a from ids))),
          'ok', 'a fresh minute window lets the same insert through');

-- ── 7. cards: 60 per minute, and an idempotent replay is free ─────────────
delete from public.rate_limit_counters;
create temp table first_card on commit drop as
  select (pg_temp.web((select mia from ids), 'mcp_create_card',
    jsonb_build_object('list_id', (select backlog from ids)::text, 'title', 'Stamped card',
                       'client_op', '11111111-1111-4111-8111-111111111111'))
    -> 'data' ->> 'card_id')::uuid as id;
select lives_ok($w$
    select pg_temp.web((select mia from ids), 'mcp_create_card',
                       jsonb_build_object('list_id', (select backlog from ids)::text, 'title', 'Stamped card',
                                          'client_op', '11111111-1111-4111-8111-111111111111'))
  $w$, 'a card create with a client_op lands');
select is(((pg_temp.web((select mia from ids), 'mcp_create_card',
    jsonb_build_object('list_id', (select backlog from ids)::text, 'title', 'Stamped card',
                       'client_op', '11111111-1111-4111-8111-111111111111'))
  -> 'data' ->> 'card_id')::uuid), (select id from first_card),
  'the replay answers with the existing card (0107 fast path)');
select is(pg_temp.hits('card_create', (select mia from ids)), 1::bigint,
          'the idempotent replay neither counted nor was refused');
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.cards (board_id, list_id, title, position, created_by)
            select %L, %L, 'Direct card ' || g, g::float8, %L
            from generate_series(1, 59) g$s$,
          (select roadmap from ids), (select backlog from ids), (select mia from ids))),
          'ok', '59 more direct card inserts reach exactly 60 in the minute');
select is(pg_temp.user_verdict((select mia from ids), format(
          $s$insert into public.cards (board_id, list_id, title, position, created_by)
            values (%L, %L, 'Direct card 61', 61::float8, %L)$s$,
          (select roadmap from ids), (select backlog from ids), (select mia from ids)), 'minute'),
          'rate_limited',
          'the 61st card in the minute: RATE_LIMITED');
update public.rate_limit_counters
  set window_start = window_start - interval '1 minute'
  where limit_name = 'card_create';
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.cards (board_id, list_id, title, position, created_by)
            values (%L, %L, 'Direct card after', 62::float8, %L)$s$,
          (select roadmap from ids), (select backlog from ids), (select mia from ids))),
          'ok', 'a fresh minute window lets the same insert through');

-- ── 8. comments: 60 per minute (direct inserts; viewers comment too) ─────
delete from public.rate_limit_counters;
-- seq is NOT NULL (0035) with no default: every direct insert allocates
-- it through the shared counter, exactly like the per-op writers do.
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.card_comments (card_id, user_id, body, seq)
            select %L, %L, 'Direct comment ' || g,
                   public.allocate_chat_seq('card_comment', %L)
            from generate_series(1, 60) g$s$,
          (select id from first_card), (select mia from ids), (select id from first_card))),
          'ok', '60 direct comment inserts in the minute land');
select is(pg_temp.user_verdict((select mia from ids), format(
          $s$insert into public.card_comments (card_id, user_id, body, seq)
            values (%L, %L, 'Direct comment 61', public.allocate_chat_seq('card_comment', %L))$s$,
          (select id from first_card), (select mia from ids), (select id from first_card)), 'minute'),
          'rate_limited',
          'the 61st comment in the minute: RATE_LIMITED');
update public.rate_limit_counters
  set window_start = window_start - interval '1 minute'
  where limit_name = 'comment_create';
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.card_comments (card_id, user_id, body, seq)
            values (%L, %L, 'Direct comment after',
                    public.allocate_chat_seq('card_comment', %L))$s$,
          (select id from first_card), (select mia from ids), (select id from first_card))),
          'ok', 'a fresh minute window lets the same insert through');

-- ── 9. messages: 60 per minute, and mention backlinks are free ────────────
delete from public.rate_limit_counters;
select lives_ok($w$
    select pg_temp.web((select mia from ids), 'mcp_post_board_message',
                       jsonb_build_object(
                         'board_id', (select roadmap from ids)::text,
                         'body', 'planning happens over on [the platform board](board:' || (select platform from ids)::text || ')'))
  $w$, 'a message mentioning another board lands');
select is(pg_temp.hits('message_create', (select mia from ids)), 1::bigint,
          'the mention backlink did not spend message budget (orbit.rate_exempt)');
select is((select count(*) from public.board_messages
           where board_id = (select platform from ids)
             and body like '%mentioned this board%'),
          1::bigint, 'the exempt backlink message itself landed in the other board''s chat');
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.board_messages (board_id, user_id, body, seq)
            select %L, %L, 'Direct message ' || g,
                   public.allocate_chat_seq('board_message', %L)
            from generate_series(1, 59) g$s$,
          (select roadmap from ids), (select mia from ids), (select roadmap from ids))),
          'ok', '59 more direct message inserts reach exactly 60 in the minute');
select is(pg_temp.user_verdict((select mia from ids), format(
          $s$insert into public.board_messages (board_id, user_id, body, seq)
            values (%L, %L, 'Direct message 61', public.allocate_chat_seq('board_message', %L))$s$,
          (select roadmap from ids), (select mia from ids), (select roadmap from ids)), 'minute'),
          'rate_limited',
          'the 61st message in the minute: RATE_LIMITED');
update public.rate_limit_counters
  set window_start = window_start - interval '1 minute'
  where limit_name = 'message_create';
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.board_messages (board_id, user_id, body, seq)
            values (%L, %L, 'Direct message after',
                    public.allocate_chat_seq('board_message', %L))$s$,
          (select roadmap from ids), (select mia from ids), (select roadmap from ids))),
          'ok', 'a fresh minute window lets the same insert through');

-- ── 10. invites: 10 per minute per person, 50 per day per workspace ───────
delete from public.rate_limit_counters;
select is(pg_temp.as_user((select olivia from ids), format(
          $s$insert into public.workspace_invites (workspace_id, email, role, status, invited_by)
            select %L, 'person' || g || '@example.test', 'member', 'pending', %L
            from generate_series(1, 10) g$s$,
          (select ws_a from ids), (select olivia from ids))),
          'ok', '10 invites in the minute land (the person ceiling)');
select is(pg_temp.user_verdict((select olivia from ids), format(
          $s$insert into public.workspace_invites (workspace_id, email, role, status, invited_by)
            values (%L, 'person11@example.test', 'member', 'pending', %L)$s$,
          (select ws_a from ids), (select olivia from ids)), 'minute'),
          'rate_limited',
          'the 11th invite in the minute: RATE_LIMITED (person window)');
select is(pg_temp.as_user((select olivia from ids), format(
          $s$insert into public.workspace_invites (workspace_id, email, role, status, invited_by)
            values (%L, 'person1@example.test', 'admin', 'pending', %L)
            on conflict (workspace_id, email) do update
              set status = 'pending', role = excluded.role$s$,
          (select ws_a from ids), (select olivia from ids))),
          'ok', 'a re-invite of the same address (the web upsert) is not refused');
select is(pg_temp.hits('invite_create', (select olivia from ids)), 10::bigint,
          'the re-invite upsert did not count (AFTER INSERT never fired)');
delete from public.rate_limit_counters
  where limit_name = 'invite_create' and window_kind = 'minute';
update public.rate_limit_counters
  set hits = 50
  where limit_name = 'invite_create_workspace' and subject_id = (select ws_a from ids);
select is(pg_temp.user_verdict((select olivia from ids), format(
          $s$insert into public.workspace_invites (workspace_id, email, role, status, invited_by)
            values (%L, 'person12@example.test', 'member', 'pending', %L)$s$,
          (select ws_a from ids), (select olivia from ids)), 'day'),
          'rate_limited',
          'the 51st invite of the day for the workspace: RATE_LIMITED (workspace window)');
update public.rate_limit_counters
  set window_start = window_start - interval '1 day'
  where limit_name = 'invite_create_workspace';
select is(pg_temp.as_user((select olivia from ids), format(
          $s$insert into public.workspace_invites (workspace_id, email, role, status, invited_by)
            values (%L, 'person12@example.test', 'member', 'pending', %L)$s$,
          (select ws_a from ids), (select olivia from ids))),
          'ok', 'a fresh day window lets the same invite through');

-- ── 11. writes with no acting person never count ─────────────────────────
delete from public.rate_limit_counters;
-- The harnesses above leave the impersonated JWT claims on the
-- transaction; maintenance has none, so clear them before acting as
-- the base role (this is the seed's and a migration's exact context).
select set_config('request.jwt.claims', '', true);
select lives_ok($n$
    do $d$
    begin
      insert into public.boards (name, workspace_id, created_by)
      values ('Maintenance board', (select ws_a from ids), (select olivia from ids));
      insert into public.lists (board_id, name, position)
      values ((select id from public.boards where name = 'Maintenance board'), 'Imported list', 1);
      insert into public.workspace_invites (workspace_id, email, role, status, invited_by)
      values ((select ws_a from ids), 'maintenance@example.test', 'member', 'pending',
              (select olivia from ids));
    end
    $d$
  $n$, 'seed-style writes with no acting person all land');
select is((select count(*) from public.rate_limit_counters), 0::bigint,
          'and none of them counted (seed, migrations, maintenance stay free)');
-- The service-role leg reads its ids as the base role FIRST: a SET
-- ROLE'd user cannot read this session's temp tables either.
select lives_ok($n$
    do $d$
    declare
      v_role  text := (select role_name from base);
      v_board uuid := (select roadmap from ids);
      v_list  uuid := (select backlog from ids);
      v_user  uuid := (select mia from ids);
    begin
      perform set_config('role', 'service_role', true);
      begin
        insert into public.cards (board_id, list_id, title, position, created_by)
        values (v_board, v_list, 'Service card', 99::float8, v_user);
      exception when others then
        perform set_config('role', v_role, true);
        raise;
      end;
      perform set_config('role', v_role, true);
    end
    $d$
  $n$, 'a service-role write (the maintenance key''s shape) lands');
select is((select count(*) from public.rate_limit_counters), 0::bigint,
          'service-role maintenance never counts either');

-- ── 12. the relaxation the seed applies (local + CI only) ────────────────
delete from public.rate_limit_counters;
update public.rate_limits set max_count = 1000000;
select is(pg_temp.as_user((select mia from ids), format(
          $s$insert into public.lists (board_id, name, position)
            select %L, 'Relaxed list ' || g, (100 + g)::float8
            from generate_series(1, 30) g$s$,
          (select roadmap from ids))),
          'ok', 'the seed''s relaxed ceilings let a 30-list burst through (the e2e/perf shape)');

select * from finish();
rollback;
