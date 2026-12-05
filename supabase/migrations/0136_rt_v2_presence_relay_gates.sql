-- 0136: rt v2 — the browser-channel gate learns the versioned presence and
-- relay topics (card #284 part b, ADR-0030 D5, rules A1/A4).
--
-- Part a (0129) stored and rotated 'presence' and 'relay' versions in
-- realtime_topic_versions but left 0102's browser grammar UNVERSIONED —
-- its header names the versioned client join as "the stacked PR b". This
-- migration is that stacked half: realtime_topic_allows (the
-- private-channel join gate, 0102:41) learns the versioned names
-- presence-board-<uuid>:<v> and ws-relay-<uuid>:<v>, admitting a join
-- only when the caller holds the access the scope needs AND the version
-- it names is the CURRENT one (0128's coalesce semantics: a missing row
-- reads as version 1). A removed member's rejoin on the old version is
-- refused, and their RLS-scoped version read stops returning rows — the
-- client's poll treats that as revocation and stops.
--
-- GRACE — the unversioned names stay admitted for this release: a tab
-- still running the previous client bundle joins presence-board-<id>
-- with no :v suffix, and refusing it would kill presence and the relay
-- for every open session at deploy time. The contract card (#296)
-- removes the unversioned names entirely; until then both grammars pass.
-- (0102's regexes were exact-match, so this file's function REPLACES the
-- whole body — created here, never editing 0102.)
--
-- Known gap, recorded for #296: 0129's rotate notice rides the OLD
-- UNVERSIONED name (0129:137-138, 'presence-board-<id>'). Part b's
-- client never hears it — it sits on the versioned name and learns of a
-- rotation from its version poll, the same rule the v2 data topics use
-- (ADR-0030: the poll is the truth, A4). Harmless under the grace window
-- (the notice still reaches old-bundle tabs); #296 must move the notice
-- to the versioned old name when it removes the unversioned grammar.
--
-- A1 is preserved: the data topics (board:/workspace:/user:) stay in
-- realtime_topic_version_allows (0128) and OUT of this function; the two
-- gates remain disjoint (suite 36 pins that). No table, policy or
-- trigger changes here — realtime.messages' two policies (0102:87-101)
-- call this function by name and pick up the new grammar untouched.

create or replace function public.realtime_topic_allows(p_topic text)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  v_id  uuid;
  v_ver bigint;
begin
  -- Board topics, unversioned (the grace grammar — see header).
  if p_topic ~ '^presence-board-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := substring(p_topic from 16)::uuid;
    return public.user_board_access(v_id) is not null;
  end if;

  -- Workspace topics, unversioned (the grace grammar — see header).
  if p_topic ~ '^ws-relay-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_id := substring(p_topic from 10)::uuid;
    return public.user_workspace_role(v_id) is not null;
  end if;

  -- Board presence topics, versioned (D5): any effective board access,
  -- at the current version. 'presence-board-' is 15 chars; the uuid is
  -- 16..51, the version 53.. (0128's regex discipline: {1,18} digits
  -- keeps the bigint cast safe).
  if p_topic ~ '^presence-board-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,18}$' then
    v_id  := substring(p_topic from 16 for 36)::uuid;
    v_ver := substring(p_topic from 53)::bigint;
    return public.user_board_access(v_id) is not null
      and v_ver = coalesce((
        select tv.version from public.realtime_topic_versions tv
        where tv.scope = 'presence' and tv.scope_id = v_id
      ), 1);
  end if;

  -- Workspace relay topics, versioned (D5): workspace membership, at the
  -- current version. 'ws-relay-' is 9 chars; the uuid is 10..45, the
  -- version 47...
  if p_topic ~ '^ws-relay-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,18}$' then
    v_id  := substring(p_topic from 10 for 36)::uuid;
    v_ver := substring(p_topic from 47)::bigint;
    return public.user_workspace_role(v_id) is not null
      and v_ver = coalesce((
        select tv.version from public.realtime_topic_versions tv
        where tv.scope = 'relay' and tv.scope_id = v_id
      ), 1);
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

-- 0102's grant is unchanged; create or replace keeps it. The revoke/grant
-- pair below re-states it so the function's privileges are explicit even
-- if a future migration drops and recreates the function (privileges do
-- not survive a drop).
revoke execute on function public.realtime_topic_allows(text) from public, anon;
grant execute on function public.realtime_topic_allows(text) to authenticated;
