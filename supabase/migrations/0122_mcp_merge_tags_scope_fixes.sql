-- 0122_mcp_merge_tags_scope_fixes.sql — card #225 (merge_tags scope flaws).
--
-- Three flaws in mcp_merge_tags, from the card's DB-agent comment:
--
-- 1. A duplicated scope check: the target tag's workspace was tested
--    twice in the same guard, doing the work of nothing.
-- 2. The op permission was only ever checked on the SOURCE tag's
--    workspace. Since the guard runs before the same-workspace
--    validation, a connection with merge_tags on A but not on B could
--    reach the cross-workspace VALIDATION branch with a workspace-B
--    tag as the target — an OUT_OF_SCOPE-shaped question answered with
--    a VALIDATION leak about workspace B. Both tags must carry the op
--    grant, fail-closed.
-- 3. The "if not found" branch after the source-tag delete could never
--    fire: the intervening `perform set_config('orbit.purge', '', …)`
--    overwrote FOUND (PERFORM sets it from the rows its query
--    produced — set_config always yields one). A member whose RLS
--    delete policy refuses the row (tags_delete_admin is
--    owners/admins) got ok:true with the tag surviving — a silent
--    fake-success. Row count, captured straight off the DELETE, is the
--    honest signal; zero rows raises the op's NOT_FOUND.

create or replace function public.mcp_merge_tags(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  v_count int;
  v_deleted int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if not exists (select 1 from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid)
     or not exists (select 1 from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid) then
    perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag'));
  end if;
  -- Both ends of the merge carry the connection's scope AND its op
  -- grant for the merge_tags op (the source-only grant used to be the
  -- whole check, and the target's scope test appeared twice).
  if not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid))
     or not public.mcp_scope_ok(p_scope, (select t.workspace_id from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid))
     or not public.mcp_op_ok(p_ws_ops, 'merge_tags', (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid))
     or not public.mcp_op_ok(p_ws_ops, 'merge_tags', (select t.workspace_id from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid)
     is distinct from
     (select t.workspace_id from public.tags t where t.id = (p_arg->>'target_tag_id')::uuid) then
    perform public.orb_raise('VALIDATION', 'cannot merge tags from different workspaces', jsonb_build_object('entity', 'workspace'));
  end if;
  -- Owners/admins: links move to the target (duplicates skipped),
  -- the source tag disappears.
  if (p_arg->>'source_tag_id')::uuid = (p_arg->>'target_tag_id')::uuid then
    perform public.orb_raise('VALIDATION', 'source and target are the same tag', jsonb_build_object('entity', 'tag'));
  end if;
  -- v_count = cards that actually moved (row count of the insert).
  insert into public.card_tags (card_id, tag_id)
  select ct.card_id, (p_arg->>'target_tag_id')::uuid
  from public.card_tags ct
  where ct.tag_id = (p_arg->>'source_tag_id')::uuid
    and not exists (
      select 1 from public.card_tags t2
      where t2.card_id = ct.card_id and t2.tag_id = (p_arg->>'target_tag_id')::uuid
    );
  get diagnostics v_count = row_count;
  -- The merge's source-tag removal is the one deliberate deletion:
  -- the capsule's guard stands down for it (owners/admins-gated op,
  -- the same standing-down the sanctioned purge uses). NOTE: text
  -- chips citing the source tag still dangle — rewriting message
  -- bodies is a separate piece of work.
  perform set_config('orbit.purge', 'on', true);
  delete from public.tags where id = (p_arg->>'source_tag_id')::uuid;
  -- Row count, not FOUND: the set_config calls around the delete set
  -- FOUND themselves, so the old `if not found` could never fire and a
  -- refused delete answered ok:true with the tag still standing.
  get diagnostics v_deleted = row_count;
  perform set_config('orbit.purge', '', true);
  if v_deleted = 0 then perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag')); end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('target_tag_id', (p_arg->>'target_tag_id')::uuid, 'merged_tag_id', (p_arg->>'source_tag_id')::uuid, 'cards_moved', v_count));

end;
$$;

revoke execute on function public.mcp_merge_tags(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_merge_tags(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
