-- 0102: browser channels are private and authorized by RLS (card #133).
--
-- The browser's broadcast/presence channels (board presence + drag/op
-- relay, the workspace op relay) now join with `config: { private: true }`,
-- so channel membership is authorized by the database. Private-channel
-- authorization is evaluated against RLS policies on realtime.messages:
-- the realtime server runs a rolled-back query per feature — an INSERT
-- (with check) for sends, a SELECT (using) for receives — as the joining
-- user. Without policies every private join is denied; these two are the
-- allow-list.
--
-- Authorization is by TOPIC:
--   * presence-board-<board>  → public.user_board_access(<board>) is not
--     null (any effective access — a view-only member still watches and
--     still publishes presence; presence is a viewing signal, not a
--     write).
--   * ws-relay-<workspace>    → public.user_workspace_role(<workspace>)
--     is not null.
--   * tag-events:<workspace>   → same workspace test (the tag feed).
--   * theme-<user>            → auth.uid() = <user> (a user's own topic).
-- Anything else — unknown prefix, wrong separator, missing or malformed
-- id — is DENIED, never raised: a bad topic must fail closed, not 500.
--
-- Never `alter table realtime.messages`: RLS is already enabled on the
-- table (realtime locks the schema down; the statement fails as a
-- non-owner and aborts the migration). postgres_changes-only channels
-- need no realtime.messages policy: their row events are already
-- authorized per-event by the underlying table's RLS, for private and
-- public channels alike.
--
-- Join-time note: policies are evaluated when the channel joins (and
-- when a new token arrives); a member removed mid-session keeps their
-- joined channel until their token expires. The versioned-topic design
-- that closes that window is a later card — deliberately not built here.

-- ── the topic gate ────────────────────────────────────────────────────
-- One predicate shared by the read and the write policy, so the two can
-- never drift. Invoker-run: the membership helpers are security definer
-- and read auth.uid() themselves; the uuid cast is guarded by the topic
-- regex (a malformed topic never reaches the cast).
create or replace function public.realtime_topic_allows(p_topic text)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  v_id uuid;
begin
  -- Board topics (presence avatars, drag ghosts, the op relay).
  if p_topic ~ '^presence-board-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := substring(p_topic from 16)::uuid;
    return public.user_board_access(v_id) is not null;
  end if;

  -- Workspace topics (the workspace op relay).
  if p_topic ~ '^ws-relay-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := substring(p_topic from 10)::uuid;
    return public.user_workspace_role(v_id) is not null;
  end if;

  -- The tag feed (same membership surface as the relay).
  if p_topic ~ '^tag-events:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := substring(p_topic from 12)::uuid;
    return public.user_workspace_role(v_id) is not null;
  end if;

  -- A user's own topic (theme sync): that user only.
  if p_topic ~ '^theme-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := substring(p_topic from 7)::uuid;
    return auth.uid() = v_id;
  end if;

  -- Unknown or malformed topic: denied, not raised.
  return false;
end;
$$;

revoke execute on function public.realtime_topic_allows(text) from public, anon;
grant execute on function public.realtime_topic_allows(text) to authenticated;

-- ── the policies ──────────────────────────────────────────────────────
-- Receive (select) and send (insert) for the private browser channels:
-- broadcast and presence only. The realtime server's join check runs one
-- of these per feature of the channel; a channel whose topic fails both
-- is refused at join.
create policy realtime_browser_channels_read on realtime.messages
  for select
  to authenticated
  using (
    extension in ('broadcast', 'presence')
    and public.realtime_topic_allows(topic)
  );

create policy realtime_browser_channels_write on realtime.messages
  for insert
  to authenticated
  with check (
    extension in ('broadcast', 'presence')
    and public.realtime_topic_allows(topic)
  );
