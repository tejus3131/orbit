-- 0087: switch on the row-level security three tables never had, and close
-- the allocator tables to the API roles.
--
-- 0018 (card_assignees), 0020 (notifications) and 0022 (push_subscriptions)
-- wrote policies but never ran `enable row level security`, so the
-- policies were inert: with the public publishable key, anon could read
-- and write every notification, assignment and push endpoint. L0 rule 2
-- ("every table gets RLS in the same migration that creates it") — this is
-- the fix the pgTAP harness (supabase/tests/02_rls) flagged.
--
-- Existing policies, checked against every caller before switching on:
--   notifications   select/update own (user_id = auth.uid()); insert when
--                   board_id is null or the actor can see the board (0028).
--                   Web inserts (src/server/notify.ts insertNotifications,
--                   request client) and the MCP inserts (mcp_exec and the
--                   mcp_<op> functions, both invoker, as the PAT user) all
--                   insert on a board the actor can see, or board-less.
--                   No caller RETURNs the inserted rows. Deletes happen only
--                   through the service client (notify.ts) and
--                   mcp_dismiss_access_requests (security definer).
--   card_assignees  select with board access; insert/delete with edit
--                   access — exactly the web (updateCard: delete then
--                   insert) and MCP (update_card) replace-the-set paths.
--                   Nothing UPDATEs the table.
--   push_subscriptions own rows only. The one path the policies do NOT
--                   cover: savePushSubscription's upsert on `endpoint` when
--                   the endpoint is already registered to ANOTHER account
--                   (two accounts signing in on one browser share the
--                   endpoint). The upsert's UPDATE would hit the other
--                   user's row and fail, leaving the first account's
--                   pushes landing on this browser. save_push_subscription
--                   below keeps the old "the browser's current account owns
--                   its endpoint" behaviour.
-- Service-role callers (src/server/notify.ts, src/server/push.ts) bypass
-- RLS and are unaffected. FK cascades (card / board / profile deletes) are
-- not subject to RLS.
--
-- Existing rows are untouched: this only changes who can see and write
-- them.

alter table public.notifications enable row level security;

-- 0028's insert policy lets board-less rows through for "any signed-in
-- user", but it was written without `to authenticated`, so once RLS is on
-- anon could still insert board-less rows (an invite or team notification
-- with arbitrary body text) into anyone's inbox. Same predicate, signed-in
-- callers only.
drop policy if exists notifications_insert_actor on public.notifications;
create policy notifications_insert_actor on public.notifications
  for insert to authenticated with check (
    board_id is null
    or public.user_board_access(board_id) is not null
  );
alter table public.card_assignees enable row level security;
alter table public.push_subscriptions enable row level security;

-- Claim this browser's push endpoint for the signed-in user (insert, or
-- take it over from whichever account registered it before). SECURITY
-- DEFINER because the takeover rewrites a row the caller cannot see under
-- push_subscriptions' own-rows policies; the function only ever writes
-- auth.uid() as the owner, and an endpoint is an unguessable capability
-- URL minted by the caller's own browser.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  if coalesce(p_endpoint, '') = '' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'incomplete push subscription';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end;
$$;

revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated, service_role;

-- Allocator counters (0034 list_seq / board_seq, 0035 chat_seq). Every
-- writer is SECURITY DEFINER and owned by the migration role, which owns
-- the tables and so bypasses RLS: allocate_card_position,
-- allocate_list_position, allocate_chat_seq, chat_seq_board_cleanup and
-- chat_seq_card_cleanup. Nothing reads them directly, so the API roles
-- lose every privilege and RLS goes on with no policies (deny by default).
-- Existing counter rows are untouched.
revoke all on table public.list_seq, public.board_seq, public.chat_seq from anon, authenticated;
alter table public.list_seq enable row level security;
alter table public.board_seq enable row level security;
alter table public.chat_seq enable row level security;

-- mcp_dismiss_access_requests is SECURITY DEFINER (it deletes other
-- admins' access_request rows). Its own auth.uid() admin check refuses
-- anon, but anon has no business calling it at all.
revoke execute on function public.mcp_dismiss_access_requests(uuid, uuid, uuid) from public, anon;
