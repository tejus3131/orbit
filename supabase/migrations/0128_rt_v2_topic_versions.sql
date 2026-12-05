-- 0128: rt v2 — topic versions and receive-only data topics (card #283,
-- ADR-0030 D1, RFC § Topic auth / § Topic versions).
--
-- The data topics `board:<id>:<v>`, `workspace:<id>:<v>` and `user:<uid>`
-- are receive-only for browsers: only database triggers (card #284/RT03,
-- #282/RT04 onward) ever put messages on them. This migration builds the
-- authorization half:
--
--   * realtime_topic_versions — one row per scope, the topic version.
--     Bumping it (removing someone's access) invalidates the old topic
--     name; no write path exists for clients (no insert/update/delete
--     policy, and the grants are revoked — A4 says triggers bump it, and
--     RT03 is the card that adds them).
--   * realtime_topic_version_allows — the receive gate for data topics.
--     It admits ONLY a well-formed data topic at the scope's current
--     version for a caller with access (same security-definer predicates
--     the domain tables already trust: user_board_access, 0023:241;
--     user_workspace_role, 0004:84; the user topic only for that user).
--     A version row is created when RT03 first bumps; until then the
--     column default of 1 is the current version — a missing row reads
--     as version 1, so `board:<id>:1` is the live topic today.
--   * one new SELECT-only policy on realtime.messages for broadcast.
--
-- Deliberately NOT here:
--   * nothing in realtime_topic_allows changes — that function feeds the
--     write policy too (0102:95), and a data topic must never be
--     sendable (A1). The two gates are disjoint: the browser gate knows
--     presence-board-/ws-relay-/tag-events:/theme- only; this one knows
--     board:/workspace:/user: only. A topic failing both cannot join.
--   * no ALTER TABLE realtime.messages — RLS is already enabled (0102:24),
--     the statement fails as a non-owner and would abort the migration.
--   * no version-bump triggers, no broadcast triggers, no client code.
--
-- Malformed topics are denied, never raised, the 0102 way: the regex
-- admits only lowercase uuids and at most 18 digits (a longer digit run
-- would overflow the bigint cast), so a malformed topic never reaches a
-- cast; anything unmatched falls through to `false`.

-- ── the version table ─────────────────────────────────────────────────
create table public.realtime_topic_versions (
  scope    text   not null,
  scope_id uuid   not null,
  version  bigint not null default 1,
  primary key (scope, scope_id),
  constraint realtime_topic_versions_scope_check
    check (scope in ('board', 'workspace', 'user'))
);

alter table public.realtime_topic_versions enable row level security;

-- Readable only by a caller with access to the scope — the same test the
-- receive gate applies, so the two can never drift apart. Writes: no
-- policy at all (RLS refuses everything), and the default grants are
-- revoked so the refusal is total. The service role (the RT03/RT04
-- triggers) bypasses RLS.
create policy realtime_topic_versions_read on public.realtime_topic_versions
  for select
  to authenticated
  using (
    (scope = 'board' and public.user_board_access(scope_id) is not null)
    or (scope = 'workspace' and public.user_workspace_role(scope_id) is not null)
    or (scope = 'user' and scope_id = auth.uid())
  );

revoke all on public.realtime_topic_versions from anon;
revoke insert, update, delete, truncate on public.realtime_topic_versions
  from authenticated;
grant select on public.realtime_topic_versions to authenticated;

-- ── the data-topic gate ───────────────────────────────────────────────
-- Receive-only companion to realtime_topic_allows: invoker-run (the
-- membership helpers are security definer and read auth.uid()
-- themselves), regex-guarded casts, fail-closed fall-through.
create or replace function public.realtime_topic_version_allows(p_topic text)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  v_id  uuid;
  v_ver bigint;
begin
  -- board:<uuid>:<v> — any effective board access, at the current version.
  if p_topic ~ '^board:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,18}$' then
    v_id  := substring(p_topic from 7 for 36)::uuid;
    v_ver := substring(p_topic from 44)::bigint;
    return public.user_board_access(v_id) is not null
      and v_ver = coalesce((
        select tv.version from public.realtime_topic_versions tv
        where tv.scope = 'board' and tv.scope_id = v_id
      ), 1);
  end if;

  -- workspace:<uuid>:<v> — workspace membership, at the current version.
  if p_topic ~ '^workspace:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,18}$' then
    v_id  := substring(p_topic from 11 for 36)::uuid;
    v_ver := substring(p_topic from 48)::bigint;
    return public.user_workspace_role(v_id) is not null
      and v_ver = coalesce((
        select tv.version from public.realtime_topic_versions tv
        where tv.scope = 'workspace' and tv.scope_id = v_id
      ), 1);
  end if;

  -- user:<uid> — a user's own topic, unversioned (no :v in the grammar).
  if p_topic ~ '^user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := substring(p_topic from 6 for 36)::uuid;
    return auth.uid() = v_id;
  end if;

  -- Unknown or malformed topic: denied, not raised.
  return false;
end;
$$;

revoke execute on function public.realtime_topic_version_allows(text)
  from public, anon;
grant execute on function public.realtime_topic_version_allows(text)
  to authenticated;

-- ── the receive policy ────────────────────────────────────────────────
-- Select-only, broadcast only: a data topic admits receiving and nothing
-- else. The write policy (0102:95) is untouched and cannot cover a data
-- topic, so an authenticated INSERT on one is refused.
create policy realtime_data_topics_read on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and public.realtime_topic_version_allows(topic)
  );
