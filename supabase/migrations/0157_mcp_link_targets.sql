-- Where the items of an MCP answer live, so the edge function can hand the
-- agent a link its human can open. Most answers name a card or a comment
-- without its board, and a link needs the board.
--
-- It reads past row security on purpose and is for the edge function alone:
-- it is only ever asked about ids the caller was just given.

create function public.mcp_link_targets(p_ids uuid[])
returns table (id uuid, board_id uuid, card_id uuid, message_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.board_id, c.id, null::uuid from public.cards c where c.id = any (p_ids)
  union all
  -- A comment, or a message in a board's chat. Other channels have no page.
  select m.id, coalesce(m.board_id, c.board_id), m.card_id, m.id
  from public.messages m left join public.cards c on c.id = m.card_id
  where m.id = any (p_ids) and m.deleted_at is null and coalesce(m.board_id, c.board_id) is not null
  union all
  select l.id, l.board_id, null, null from public.lists l where l.id = any (p_ids)
  union all
  select b.id, b.id, null, null from public.boards b where b.id = any (p_ids)
$$;
revoke all on function public.mcp_link_targets(uuid[]) from public, anon, authenticated;
grant execute on function public.mcp_link_targets(uuid[]) to service_role;
