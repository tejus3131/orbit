-- 0126_list_delete_guard_open_cards.sql — card #225 (item A).
--
-- The #268 feature (0115) is: a list with no OPEN cards can be deleted;
-- resolved cards never count. mark_list_deleted — the one write path
-- the web and MCP deletes actually take — already counts only open
-- cards. But the hard row-delete backstop, guard_list_delete (0060,
-- redefined 0085), still counted EVERY card in the list and refused
-- with "this list still holds cards — move or resolve them first" —
-- copy the resolved cards make a lie of: they cannot be resolved again,
-- and moving them elsewhere is not what the feature asked for. This
-- aligns the backstop with the feature's own predicate ("resolved_at
-- is null counts, resolved cards never do"): only an unresolved card
-- blocks the delete, and the refusal says so — the catalogue's
-- PRECONDITION text, the same words mark_list_deleted raises.
--
-- Purge keeps standing the guard down (orbit.purge, 0085), the trigger
-- binding (lists_capsule_guard, 0060) is untouched, and the freeze and
-- live-list guards (0115) are unaffected.
--
-- One honest limit, pinned in 28_delete_finished_lists.test.sql: a HARD
-- row delete still cannot erase a fully-resolved list — once this
-- guard steps aside, the list→cards cascade reaches guard_card_delete
-- (0060), the capsule's last line, which refuses to erase card
-- history outside the purge path. That refusal is what makes 0115's
-- promise ("its resolved cards are KEPT") hold against stray hard
-- deletes; loosening it is a capsule decision, not this migration's.
-- The feature's delete — the soft mark every writer actually takes —
-- is unchanged and already open to fully-resolved lists.
--
-- Not destructive: a function redefinition — nothing the
-- check-migrations lint counts is dropped.

create or replace function public.guard_list_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('orbit.purge', true), '') = 'on' then
    return old;
  end if;
  -- #268: only OPEN cards refuse. Resolved cards never count — under
  -- the soft mark (0115) they stay, with their history, under the
  -- hidden row.
  if exists (select 1 from public.cards c
             where c.list_id = old.id and c.resolved_at is null) then
    raise exception 'this list still has open cards — move or resolve them first';
  end if;
  return old;
end;
$$;
