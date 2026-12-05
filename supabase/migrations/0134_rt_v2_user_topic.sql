-- 0134: rt v2 — the personal topic: user notices for inbox and memberships
-- (card #287, RT06. ADR-0030 D2 + the payload table; 0132/0133 are the
-- templates — the same one-function-per-table shape, the same
-- exception-guarded private=true realtime.send, the same pinned key sets,
-- the same dead-scope skips.)
--
-- The last two of the five server producers that must go are
-- `notificationsStream` (src/lib/notifications.ts) and `myMembershipWatch`
-- (src/lib/workspaces/streams.ts). This migration replaces them at the
-- database layer: every write that today wakes those producers now ALSO
-- emits ONE id-only notice on the recipient's personal topic
-- `user:<uid>` — the unversioned data topic whose receive gate 0128
-- already built (realtime_topic_version_allows: `user:<uid>` admits ONLY
-- auth.uid() = the named user; the write policy can never cover it
-- because realtime_topic_allows does not know the grammar — A1 is
-- satisfied by construction, and NOTHING here touches
-- realtime_topic_allows or adds any row to realtime_topic_allows).
--
-- The ADR's payload table, user-topic rows (D2 — notice = id-only, the
-- client's targeted RLS-scoped read is the truth):
--
--   * notifications      — entity `notification`,      id = the row's id.
--     insert / update (the seen-at marks) / delete (including the card,
--     board and account cascades — the inbox rows are gone, one notice
--     each). The table has NO soft delete; a body/href/name never rides.
--   * workspace_members  — entity `workspace_member`,  id = workspace_id
--     (the composite-PK rule 0132 pinned). ONLY the row's own user is
--     notified — a member's own membership insert/update/delete. The
--     workspace topic keeps carrying the full row for the whole roster.
--   * workspace_invites  — entity `workspace_invite`,  id = the invite's
--     id, addressed by resolving the invite's email to a profile
--     (lower() on both sides, the 0099 accept-binding comparison):
--     create (insert), revoke (delete), and accept-elsewhere (the
--     pending → accepted UPDATE — an invite accepted from the email link
--     or another tab must wake THIS user's inbox, the #140 parity). A
--     re-invite re-arm (an UPDATE that does not transition
--     pending → accepted) is silent on the personal topic — the card's
--     op list is create/revoke/accept; the workspace topic's 0132 notice
--     already covers the workspace's admins. email and token are never
--     broadcast (0004:60-70 — the id-only notice is the whole event).
--
-- Workspaces are NOT on the personal topic: ADR-0030's payload table
-- assigns `workspaces` to the workspace topic only (full row, members).
-- Recorded on the card and in the PR per the card's instruction — a
-- workspace rename reaches a member through the workspace topic's full
-- row; whether the dashboard's my-memberships view needs a personal
-- ping is the client-consumer card's call, not this migration's
-- invention.
--
-- Why no rev (the card's "live revision read" phrasing is the 0133
-- template): the ADR pins user-topic notices to carry NO rev — "the
-- targeted read is the truth" — and 0128's grammar gives the user scope
-- no version suffix (`user:<uid>`, never `user:<uid>:<v>`), so there is
-- no revision row to read and the no-revision-row skip has no
-- counterpart here. The 0133 pattern's LIVE-READ half survives as the
-- live backing-row checks below; the key set this migration pins for
-- every envelope is EXACTLY {entity, id, op} — no row, no rev — and the
-- pgTAP suite asserts it per op.
--
-- Dead / skip paths (documented, all silent — no raise):
--   * an invite whose email has no profile (the pre-signup invite): no
--     personal topic exists — skip. The workspace topic's notice still
--     fires for the admins; email delivery handles the invitee.
--   * a recipient whose profile row is already gone (the account-delete
--     cascade removing their notifications and memberships in the same
--     statement): the personal topic of a deleted account has no listener
--     ever again — skip.
--   * a workspace DELETE cascading memberships away is NOT skipped, by
--     design: the personal topic is keyed by the user's uid, not by the
--     workspace (RT03's critical design point — removal from a
--     workspace bumps the workspace/board topic versions but cannot
--     revoke user:<uid>), so the removal notice still reaches the
--     removed person. A dying WORKSPACE topic skips (0132); a personal
--     topic does not die with it.
--   * no soft delete exists on any of the three tables, so there are no
--     tombstone paths; nothing here can ever broadcast a tombstone.
--
-- Events per op (each notice is ONE realtime.send on ONE user topic):
--   notifications   insert / update / delete → 1 notice to the row's user_id
--                   (a cascade emits one per row; mark-all-read emits one
--                   per row)
--   workspace_members insert / update / delete → 1 notice to the row's
--                   user_id (in addition to 0132's workspace-topic event)
--   workspace_invites insert → 1 notice to the invitee's uid (when the
--                   email resolves); delete → 1; UPDATE → 1 only on the
--                   pending → accepted transition. The web invite path
--                   additionally inserts a notification row, whose own
--                   notice rides separately (the card mandates both).
--
-- A2: every payload is exactly jsonb_build_object('entity', …, 'id', …,
-- 'op', …) — NEVER to_jsonb(NEW) wholesale; no email, token or
-- secret-shaped column is named anywhere in this file. A3: every send is
-- exception-guarded. A4: nothing here bumps any version — the user scope
-- is unversioned and the workspace/board bumps belong to 0129/0132. The
-- 42703 trap is avoided by construction: one function per table, every
-- `new.<col>` / `old.<col>` reference compile-safe against its own
-- rowtype.

-- ── notifications: the inbox notice ──────────────────────────────────
create or replace function public.rt_user_broadcast_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user  uuid;
  v_id    uuid;
  v_topic text;
  v_op    text;
begin
  v_user := coalesce(new.user_id, old.user_id);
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
$$;

revoke all on function public.rt_user_broadcast_notification()
  from public, anon, authenticated;

drop trigger if exists rt_user_broadcast_notifications on public.notifications;
create trigger rt_user_broadcast_notifications
  after insert or update or delete on public.notifications
  for each row execute function public.rt_user_broadcast_notification();

-- ── workspace_members: a member's own membership notice ──────────────
create or replace function public.rt_user_broadcast_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user  uuid;
  v_ws    uuid;
  v_topic text;
  v_op    text;
begin
  v_user := coalesce(new.user_id, old.user_id);
  v_ws   := coalesce(new.workspace_id, old.workspace_id);
  v_op   := lower(TG_OP);

  -- A dead recipient (the account-delete cascade): skip, the header's
  -- dead-recipient path.
  if v_user is null or v_ws is null
     or not exists (select 1 from public.profiles p where p.id = v_user) then
    return null;
  end if;

  -- NO workspace-existence gate, deliberately: the personal topic is
  -- keyed by the user's uid and never dies with the workspace, so a
  -- workspace DELETE cascading the membership away still wakes the
  -- departed member (RT03's removal design point; see the header).

  v_topic := 'user:' || v_user;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'workspace_member', 'id', v_ws, 'op', v_op),
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_user_broadcast_membership()
  from public, anon, authenticated;

drop trigger if exists rt_user_broadcast_memberships on public.workspace_members;
create trigger rt_user_broadcast_memberships
  after insert or update or delete on public.workspace_members
  for each row execute function public.rt_user_broadcast_membership();

-- ── workspace_invites: the invitee's personal notice ─────────────────
create or replace function public.rt_user_broadcast_invite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_user  uuid;
  v_id    uuid;
  v_topic text;
  v_op    text;
begin
  v_id := coalesce(new.id, old.id);

  if TG_OP = 'UPDATE' then
    -- Only the accept transition wakes the invitee's inbox (the #140
    -- parity): a re-invite re-arm or a same-status touch is silent on
    -- the personal topic (0132's workspace-topic notice already covers
    -- the workspace's admins; email carries the resend).
    if old.status = 'pending' and new.status = 'accepted' then
      v_op := 'update';
    else
      return null;
    end if;
  else
    v_op := lower(TG_OP);
  end if;

  v_email := lower(coalesce(new.email, old.email));

  -- Resolve the invitee's personal topic from the invite's email (the
  -- 0099 accept-binding comparison, lower() on both sides). No profile
  -- for the email = a pre-signup invite = no personal topic: skip.
  select p.id into v_user
  from public.profiles p
  where lower(p.email) = v_email
  limit 1;

  if v_user is null then
    return null;
  end if;

  v_topic := 'user:' || v_user;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'workspace_invite', 'id', v_id, 'op', v_op),
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_user_broadcast_invite()
  from public, anon, authenticated;

drop trigger if exists rt_user_broadcast_invites on public.workspace_invites;
create trigger rt_user_broadcast_invites
  after insert or update or delete on public.workspace_invites
  for each row execute function public.rt_user_broadcast_invite();
