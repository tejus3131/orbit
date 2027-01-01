-- 33: the keyed request limits (card #116, migration 0120).
--
-- The second half of #116: the limits that count requests rather than
-- created rows — the sign-in email, the MCP OAuth registration and
-- token exchanges (per hashed caller), and the MCP tool calls (per
-- connection). One accounting helper (rate_limit_take_keyed) answers
-- every one of them: it returns the milliseconds to wait, 0 when the
-- request is allowed.
--
-- This file pins:
--   * who may call the helper (service_role only — anon and
--     authenticated hold no execute, so no caller can spend a budget
--     that is not their own) and that the counters are closed to every
--     API role;
--   * the ceilings from the accepted list: 5 sign-in emails, 5 client
--     registrations, 10 token requests per minute, 120 tool calls per
--     minute per connection;
--   * independent budgets per key, the wait pointing at the window's
--     end (not past it), a fresh window admitting again, and a keyless
--     request passing uncounted.
--
-- The seed relaxed every ceiling for the other suites; this file runs
-- inside its own transaction, pins the REAL numbers here, and the
-- relaxation is back for everyone else after the rollback.
begin;
create extension if not exists pgtap with schema extensions;

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- Run one expression AS service_role (the edge function's and the web
-- server's role) and return its value: the caller both halves make.
create function pg_temp.svc(p_query text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_out text;
begin
  perform set_config('role', 'service_role', true);
  begin
    execute 'select (' || p_query || ')::text' into v_out;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return v_out;
end $$;

-- Run one statement AS an API role and report the SQLSTATE that stopped
-- it ('ok' when nothing did): the closure half of every verdict.
create function pg_temp.api_state(p_role text, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_state text;
begin
  perform set_config('role', p_role, true);
  begin
    execute p_sql;
    v_state := 'ok';
  exception when others then
    v_state := sqlstate;
  end;
  perform set_config('role', v_role, true);
  return v_state;
end $$;

-- The hits one key has in a limit's live window (0 when absent).
create function pg_temp.keyed_hits(p_limit text, p_key text) returns bigint
language sql as $$
  select coalesce(sum(hits), 0) from public.rate_limit_keyed_counters
  where limit_name = p_limit and subject_key = p_key
$$;

select plan(24);

-- ── 1. the ceilings the accepted list names ───────────────────────────────
-- The seed relaxed every row; pin the real numbers for this
-- transaction (the rollback restores the relaxation afterwards).
update public.rate_limits set max_count = case limit_name
  when 'sign_in_email' then 5
  when 'mcp_register' then 5
  when 'mcp_token' then 10
  when 'mcp_tool_call' then 120
  else max_count
end
where limit_name in ('sign_in_email', 'mcp_register', 'mcp_token', 'mcp_tool_call');
select is(
  (select jsonb_agg(jsonb_build_object('limit_name', limit_name, 'max_count', max_count) order by limit_name)
   from public.rate_limits
   where limit_name in ('sign_in_email', 'mcp_register', 'mcp_token', 'mcp_tool_call')),
  jsonb_build_array(
    jsonb_build_object('limit_name', 'mcp_register',   'max_count', 5),
    jsonb_build_object('limit_name', 'mcp_token',      'max_count', 10),
    jsonb_build_object('limit_name', 'mcp_tool_call',  'max_count', 120),
    jsonb_build_object('limit_name', 'sign_in_email',  'max_count', 5)
  ),
  'the four request limits carry the accepted ceilings');

-- ── 2. who may call the helper ─────────────────────────────────────────────
select is(pg_temp.api_state('anon', $$select public.rate_limit_take_keyed('sign_in_email', 'probe-key')$$),
          '42501', 'anon cannot take a keyed limit (no execute)');
select is(pg_temp.api_state('authenticated', $$select public.rate_limit_take_keyed('sign_in_email', 'probe-key')$$),
          '42501', 'a signed-in person cannot take a keyed limit (no execute)');
select is(pg_temp.svc($$public.rate_limit_take_keyed('sign_in_email', 'closure-probe')$$),
          '0', 'service_role (the web server and the edge function) may');
select is(pg_temp.api_state('authenticated', $$select count(*) from public.rate_limit_keyed_counters$$),
          '42501', 'a signed-in person cannot read the keyed counters');
select is(pg_temp.api_state('anon', $$insert into public.rate_limit_keyed_counters values ('x','y','minute', now(), 1)$$),
          '42501', 'anon cannot write the keyed counters');
select is(pg_temp.api_state('service_role', $$select count(*) from public.rate_limit_keyed_counters$$),
          '42501', 'even service_role holds no direct privilege on the counters (the helper writes as its owner)');

-- ── 3. sign-in email: 5 per minute per caller ──────────────────────────────
delete from public.rate_limit_keyed_counters;
select is(pg_temp.svc($$public.rate_limit_take_keyed('sign_in_email', 'caller-a')$$), '0',
          'sign-in email 1 of 5 in the minute is allowed');
-- calls 2-5 in one statement, each must answer 0
select is(pg_temp.svc($$(
    select count(*) = 4 from generate_series(2, 5)
    where public.rate_limit_take_keyed('sign_in_email', 'caller-a') = 0
  )$$), 'true', 'sign-in emails 2-5 of 5 in the minute are allowed');
select is(pg_temp.svc($$public.rate_limit_take_keyed('sign_in_email', 'caller-a') > 0$$), 'true',
          'the 6th sign-in email in the minute is refused with a wait');
-- The refusal's wait is the time left in the window: a real one (at
-- least a second), never past the minute. One evaluation of the take,
-- in a scalar subquery — the wait is compared, not re-taken.
select is(pg_temp.svc($$(
    with v_wait as (select public.rate_limit_take_keyed('sign_in_email', 'caller-a') as wait_ms)
    select (select wait_ms from v_wait) between 1000 and 60000
  )$$), 'true', 'the wait is a real one: at least a second, never past the minute window');
select is(pg_temp.svc($$public.rate_limit_take_keyed('sign_in_email', 'caller-b')$$), '0',
          'another caller has an independent budget');
select is(pg_temp.keyed_hits('sign_in_email', 'caller-a'), 7::bigint,
          'counted refusals keep their attempts in the window (the wait still ends with the bucket)');

-- A fresh minute window admits the same caller again.
update public.rate_limit_keyed_counters
  set window_start = window_start - interval '1 minute'
  where limit_name = 'sign_in_email';
select is(pg_temp.svc($$public.rate_limit_take_keyed('sign_in_email', 'caller-a')$$), '0',
          'a fresh minute window admits the caller again');

-- ── 4. client registration and token exchange: 5 and 10 per minute ──────────
delete from public.rate_limit_keyed_counters;
select is(pg_temp.svc($$(
    select count(*) = 5 from generate_series(1, 6)
    where public.rate_limit_take_keyed('mcp_register', 'caller-a') = 0
  )$$), 'true', 'the 5 client registrations of the minute pass, the 6th is refused');
select is(pg_temp.svc($$(
    select count(*) = 10 from generate_series(1, 11)
    where public.rate_limit_take_keyed('mcp_token', 'caller-a') = 0
  )$$), 'true', 'the 10 token requests of the minute pass, the 11th is refused');

-- ── 5. tool calls: 120 per minute per connection ───────────────────────────
delete from public.rate_limit_keyed_counters;
-- Two connections: the subject is the api_tokens row's id, so one
-- connection's burst is spent from its own budget alone.
select is(pg_temp.svc($$(
    select count(*) = 120 from generate_series(1, 121)
    where public.rate_limit_take_keyed('mcp_tool_call', '11111111-1111-4111-8111-111111111111') = 0
  )$$), 'true', 'the 120 tool calls of the minute pass, the 121st is refused');
select is(pg_temp.svc($$public.rate_limit_take_keyed('mcp_tool_call', '22222222-2222-4222-8222-222222222222')$$), '0',
          'a second connection keeps its own budget');

-- ── 6. a keyless request is not counted ────────────────────────────────────
select is(pg_temp.svc($$public.rate_limit_take_keyed('sign_in_email', '')$$), '0',
          'a keyless request is allowed and uncounted');
select is(pg_temp.svc($$public.rate_limit_take_keyed('sign_in_email', null)$$), '0',
          'a null key is allowed and uncounted');
select is((select count(*) from public.rate_limit_keyed_counters
           where subject_key in ('', 'unknown') or subject_key is null), 0::bigint,
          'the keyless calls left no counter rows');

-- ── link previews (0180): a person, and everybody together ────────────────
select is(
  (select string_agg(limit_name || ' ' || window_kind || ' ' || subject_kind, ', ' order by limit_name, window_kind)
   from public.rate_limits where limit_name like 'link_preview%'),
  'link_preview day person, link_preview minute person, link_preview_site day site',
  'opened pages are counted for a person and for everybody');
update public.rate_limits set max_count = 1 where limit_name = 'link_preview_site';
delete from public.rate_limit_keyed_counters where limit_name = 'link_preview_site';
select is(pg_temp.svc($$public.rate_limit_take_keyed('link_preview_site', 'all')$$), '0',
          'below the ceiling for everybody a page is opened');
select is(pg_temp.svc($$public.rate_limit_take_keyed('link_preview_site', 'all') > 0$$), 'true',
          'above it none is, whoever asks');

select finish();
rollback;
