-- A card can wait for a person without a question. Orbit offers Reply and Clear
-- on it, so a panel does too. Replying is a comment, which 0164 allows; clearing
-- is set_card_status, added here. Nothing else in the function changes.
create or replace function public.panel_click_exec(p_user_id uuid, p_token_id uuid, p_code text default null, p_op text default null, p_arg jsonb default '{}'::jsonb, p_workspace_ids uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_next   text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_result jsonb := jsonb_build_object('ok', true, 'data', '{}'::jsonb);
begin
  -- Ticked for this very connection: one from before permission lists may do
  -- everything an agent may, and this is not that.
  if not exists (select 1 from public.api_tokens t
                 where t.id = p_token_id and t.user_id = p_user_id
                   and t.workspace_ops->'*' ? 'panel_clicks') then
    perform public.orb_raise('OUT_OF_SCOPE', 'clicks here no longer count as yours: refresh the panel', jsonb_build_object('entity', 'connection'));
  end if;
  if p_code is not null then
    if p_op is null or p_op not in ('create_card', 'update_card', 'move_card', 'resolve_card', 'unresolve_card', 'add_comment', 'set_card_status', 'answer_card_question') then
      perform public.orb_raise('VALIDATION', 'a panel cannot do that', jsonb_build_object('op', p_op));
    end if;
    delete from public.panel_codes
    where code_hash = encode(sha256(convert_to(p_code, 'utf8')), 'hex')
      and token_id = p_token_id and expires_at > clock_timestamp();
    if not found then
      return jsonb_build_object('ok', true, 'stale', true);
    end if;
  end if;
  delete from public.panel_codes where token_id = p_token_id and expires_at <= clock_timestamp();
  insert into public.panel_codes (code_hash, token_id, expires_at)
  values (encode(sha256(convert_to(v_next, 'utf8')), 'hex'), p_token_id, clock_timestamp() + interval '1 hour');
  if p_code is not null then
    perform set_config('orbit.panel', 'true', true);
    v_result := public.mcp_exec(p_user_id, p_op, p_arg, p_workspace_ids, p_ws_ops, p_token_id);
    perform set_config('orbit.panel', '', true);
  end if;
  return v_result || jsonb_build_object('code', v_next);
end;
$function$;
