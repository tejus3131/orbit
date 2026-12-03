-- 0094: tighten purge_board's permission check, and make the definer
-- write functions executable by signed-in users only.
create or replace function public.purge_board(p_board_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws    uuid;
  v_owner uuid;
  v_cards bigint;
begin
  if p_board_id is null or auth.uid() is null then
    raise exception 'board not found or no access';
  end if;
  select b.workspace_id, b.owner_id into v_ws, v_owner
  from public.boards b where b.id = p_board_id;
  if v_ws is null then raise exception 'board not found or no access'; end if;
  if v_owner is distinct from auth.uid()
     and coalesce(public.user_workspace_role(v_ws), '') not in ('owner', 'admin') then
    raise exception 'board not found or no access';
  end if;

  select count(*) into v_cards from public.cards c where c.board_id = p_board_id;

  perform set_config('orbit.purge', 'on', true);
  delete from public.boards where id = p_board_id;
  if not found then raise exception 'board not found or no access'; end if;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'board_id', p_board_id, 'purged', true, 'cards_deleted', v_cards
  ));
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.accept_workspace_invite(text)',
    'public.delete_board_message(uuid)',
    'public.delete_comment(uuid)',
    'public.log_board_mentions(text, text, uuid, uuid, uuid)',
    'public.log_card_mentions(text, text, uuid, uuid, uuid)',
    'public.purge_board(uuid)',
    'public.purge_workspace_boards(uuid)',
    'public.resolve_card(uuid)',
    'public.unresolve_card(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
