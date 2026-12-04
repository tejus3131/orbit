-- 0120: request limits for the edge paths — the second half of card #116.
--
-- Migration 0118 caps content creation per acting person with AFTER
-- INSERT triggers, because every write path ends at the same table.
-- The limits below are different: they cap REQUESTS, and the subject is
-- not a signed-in person — a sign-in email is sent to a visitor with no
-- session, the OAuth registration/token exchanges run before any
-- credential exists, and a tool call is made by a connection (an
-- api_tokens row), not the person behind it. No trigger can see those,
-- so the two entry points that own them — the web server action and the
-- MCP edge function — call one accounting helper before doing the work.
--
-- The subjects are keyed by opaque strings, never raw addresses:
--   * ip-keyed limits (sign-in email, client registration, token
--     exchange) receive sha256(client address) from the caller — the
--     platform-set address, hashed where it is read; nothing that can
--     identify a visitor is stored;
--   * the tool-call limit receives the connection's api_tokens id.
--
-- The helper RETURNS the wait (0 = allowed) instead of raising: the
-- callers render refusals in the shapes their clients already read —
-- HTTP 429 with Retry-After for OAuth clients, the JSON-RPC error the
-- MCP transport already carries, and the sign-in form's friendly error.
-- The over-limit take keeps its increment: the windows are fixed epoch
-- buckets, so a counted refusal never extends its own wait (the wait is
-- always the time left in the current bucket) and the attempt volume
-- stays visible in the counters.
--
-- Who may call the helper: only service_role — the web server's
-- administrative client and the edge function authenticate with the
-- project's secret key. anon and authenticated hold no execute, so no
-- caller can spend a budget that is not their own.

-- ── 1. the limit configuration ───────────────────────────────────────────
-- Same table as 0118 (one row per limit and window; the local/CI seed
-- relaxes every row the same way). The subject vocabulary grows by the
-- two kinds the edge paths count; the existing rows are untouched.
alter table public.rate_limits
  drop constraint rate_limits_subject_kind_check;
alter table public.rate_limits
  add constraint rate_limits_subject_kind_check
  check (subject_kind in ('person', 'workspace', 'ip_hash', 'connection'));

insert into public.rate_limits (limit_name, window_kind, subject_kind, entity, max_count) values
  ('sign_in_email', 'minute', 'ip_hash',    'sign-in email',        5),
  ('mcp_register',   'minute', 'ip_hash',    'client registration',  5),
  ('mcp_token',      'minute', 'ip_hash',    'token request',       10),
  ('mcp_tool_call',  'minute', 'connection', 'tool call',          120);

-- ── 2. the counters for keyed subjects ───────────────────────────────────
-- Same shape as 0118's rate_limit_counters with a text key in place of
-- the person/workspace uuid: one row per (limit, subject, window
-- bucket). RLS on, no policies, and no privileges for any API role —
-- the double gate 0118 established.
create table public.rate_limit_keyed_counters (
  limit_name   text not null,
  subject_key  text not null,
  window_kind  text not null,
  window_start timestamptz not null,
  hits         bigint not null default 0,
  primary key (limit_name, subject_key, window_kind, window_start)
);

comment on table public.rate_limit_keyed_counters is
  'Live request-limit windows (0120, card #116): hits per hashed subject per bucket; written by rate_limit_take_keyed, never read by the app.';

create index rate_limit_keyed_counters_window_start
  on public.rate_limit_keyed_counters (window_start);

alter table public.rate_limit_keyed_counters enable row level security;
revoke all on public.rate_limit_keyed_counters from public, anon, authenticated, service_role;

-- ── 3. the accounting helper ─────────────────────────────────────────────
-- rate_limit_take_keyed(limit, key): counts one request against every
-- configured window for that limit and returns the milliseconds the
-- caller must wait — 0 when the request is allowed. SECURITY DEFINER
-- because the caller arrives as service_role (the web server's
-- administrative client, the edge function), which holds no privileges
-- on the counters; the fixed search_path pins every reference (all
-- qualified regardless, as in 0118).
--
-- A keyless request is not counted: the key is the caller's
-- platform-set address, hashed — and where the platform sets no address
-- header there is no subject to count, the same relaxation the seed
-- applies to the ceilings themselves. A limit with no configuration
-- row has no ceiling: the config row IS the limit, so an unknown limit
-- name allows.
create or replace function public.rate_limit_take_keyed(
  p_limit text,
  p_key text
) returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg   record;
  v_secs  int;
  v_start timestamptz;
  v_hits  bigint;
begin
  if nullif(btrim(coalesce(p_key, '')), '') is null then
    return 0;
  end if;

  -- Housekeeping, same cadence as 0118's helper: one in two hundred
  -- calls sweeps buckets older than two days, so the table stays small
  -- without a cron job (a minute window needs one minute of history;
  -- the extra day is headroom and keeps clear of the backdated rows the
  -- pgTAP suite uses to prove window resets).
  if random() < 0.005 then
    delete from public.rate_limit_keyed_counters
    where window_start < now() - interval '2 days';
  end if;

  for v_cfg in
    select window_kind, max_count
    from public.rate_limits
    where limit_name = p_limit
    order by window_kind
  loop
    v_secs := case v_cfg.window_kind
                when 'minute' then 60
                when 'hour' then 3600
                else 86400
              end;
    -- Epoch buckets, as in 0118: the boundary is the top of the minute
    -- in UTC regardless of the session's timezone, and every caller
    -- computes the same bucket start. The upsert takes the row lock, so
    -- concurrent requests serialise on the counter — the increment
    -- cannot be lost, and the read-back is the count that decides.
    v_start := to_timestamp((extract(epoch from now())::bigint / v_secs) * v_secs);

    insert into public.rate_limit_keyed_counters (limit_name, subject_key, window_kind, window_start, hits)
    values (p_limit, p_key, v_cfg.window_kind, v_start, 1)
    on conflict (limit_name, subject_key, window_kind, window_start)
    do update set hits = public.rate_limit_keyed_counters.hits + 1
    returning hits into v_hits;

    if v_hits > v_cfg.max_count then
      -- The wait is the time left in the tripped bucket, floored at a
      -- second so a refusal never promises a zero wait.
      return greatest(
        1000,
        (ceil(extract(epoch from (v_start + make_interval(secs => v_secs) - now())) * 1000))::bigint
      );
    end if;
  end loop;

  return 0;
end;
$$;

revoke execute on function public.rate_limit_take_keyed(text, text) from public, anon, authenticated;
grant  execute on function public.rate_limit_take_keyed(text, text) to service_role;
