-- 0125: the notification READ path respects board access (card #225).
--
-- The write contract (0111, 0113) only ever admits a board-scoped row
-- when BOTH the writer and the recipient can see the board, and the
-- assignment writer has filtered its recipients through the ladder
-- since 0113 (notify_new_assignees: "a note only reaches someone who
-- can see the board"). The read policy never caught up:
-- notifications_select_own (0020) answered `user_id = auth.uid()`
-- alone, so a person who cannot see a board — an outsider, or someone
-- whose access was revoked — still READ every board-scoped row ever
-- addressed to them (assignment, mention, chat, comment) in the inbox,
-- and the realtime stream delivered the same set (the publication's
-- postgres_changes respect this policy too).
--
-- The select policy now reads the same ladder the writes do
-- (user_board_access): a board-scoped row is visible only when its
-- recipient can see that board. Two kinds stay outside the test —
-- access_revoked and access_denied reach a person precisely BECAUSE
-- they cannot see the board (the revoke and the deny are the news),
-- so hiding them would break the flow the writers state (0111: the
-- revoke note "reaches the recipient AFTER their access is gone").
--
-- The update policy (notifications_update_own) is unchanged on
-- purpose: it only flips seen_at, so it names nothing about a board —
-- and a row the recipient cannot read is not clickable anyway.

drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_scoped on public.notifications
  for select using (
    user_id = auth.uid()
    and (
      -- board-less rows (invites, team membership, roles): the
      -- recipient's own, as before
      board_id is null
      -- a board-scoped row rides the recipient's own visibility —
      -- the same ladder the writers were held to
      or public.user_board_access(board_id) is not null
      -- the loss notes: they name a board the recipient cannot see
      or kind in ('access_revoked', 'access_denied')
    )
  );
