-- 0127_mcp_merge_tag_references.sql — card #225 (the dangling-references
-- half of merge_tags; 0122 fixed the op's SCOPE flaws and left this
-- deliberately open: "text chips citing the source tag still dangle —
-- rewriting message bodies is a separate piece of work").
--
-- The merge hard-deletes the source tag (the capsule guard stands down
-- for it), and tag chips travel as [label](tag:<uuid>) hrefs serialized
-- into three text surfaces (SmartTextarea.tsx): board_messages.body,
-- card_comments.body and cards.description. After the delete every chip
-- citing the source id renders a link to a tag page that answers
-- "Tag not found" (markdown.ts renders the chip unconditionally). A
-- merge means "the old tag IS the new tag", so its references follow:
-- the href retargets to the target id and the label stays exactly as
-- written — the chip simply shows the surviving tag.
--
-- The rewrite cannot run under the caller's RLS: message and comment
-- bodies are author-editable only (0057), so an invoker-side UPDATE
-- would silently skip every other member's rows — a fake-success of the
-- exact shape 0122 just fixed. It rides a guarded SECURITY DEFINER
-- helper instead, the 0046 mcp_dismiss_access_requests pattern: the
-- guard (workspace owner/admin — the same role tier the source-tag
-- delete just enforced through tags_delete_admin) is checked against
-- the CALLER's claims, so granting it to authenticated is safe.
--
-- Scope notes:
--   * Only the href substring `](tag:<source-uuid>)` is rewritten —
--     never a label, never a bare uuid in prose.
--   * The UPDATEs are scoped to the merge's own workspace: only rows
--     behind this workspace's boards are touched. A `](tag:<uuid>)`
--     substring pasted into ANOTHER workspace's text is not this
--     merge's to rewrite — the definer helper must not reach across
--     the workspace boundary even for a uuid it was handed (uuids are
--     unguessable, but the boundary here is structural, not
--     probabilistic).
--   * Tombstoned messages/comments are skipped: their mention events
--     already persist as write-time history (0077), and resurrecting
--     deleted content into the target's capsule would surprise.
--   * The retarget UPDATEs fire the 0077 tag-mention triggers, so the
--     target tag's capsule gains the (now retargeted) mentions the same
--     way any body edit would — no parallel event bookkeeping here.
--   * Historical mention events still carrying the source id stay as
--     history (0077's capsule philosophy); they render from their
--     write-time name snapshots.

create or replace function public.mcp_retarget_tag_references(
  p_workspace_id uuid,
  p_source_tag_id uuid,
  p_target_tag_id uuid
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_messages int;
  v_comments int;
  v_descriptions int;
begin
  -- The guard, against the CALLER's claims (auth.uid() reads the JWT,
  -- not the definer's role): the same owners/admins tier the source-tag
  -- delete just enforced. A merge that failed its delete never reaches
  -- this function; a caller who is not an owner/admin of the workspace
  -- must not be able to rewrite other members' text at all.
  if public.user_workspace_role(p_workspace_id) not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Fail-closed: the target must exist in THIS workspace (the source is
  -- already gone by the time the merge calls — its rows were the ones
  -- just deleted).
  if not exists (
    select 1 from public.tags t
    where t.id = p_target_tag_id and t.workspace_id = p_workspace_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag'));
  end if;

  update public.board_messages
  set body = replace(body, '](tag:' || p_source_tag_id::text || ')', '](tag:' || p_target_tag_id::text || ')')
  where deleted_at is null
    and board_id in (select b.id from public.boards b
                     where b.workspace_id = p_workspace_id)
    and position('](tag:' || p_source_tag_id::text || ')' in body) > 0;
  get diagnostics v_messages = row_count;

  update public.card_comments
  set body = replace(body, '](tag:' || p_source_tag_id::text || ')', '](tag:' || p_target_tag_id::text || ')')
  where deleted_at is null
    and card_id in (select k.id from public.cards k
                    join public.boards b on b.id = k.board_id
                    where b.workspace_id = p_workspace_id)
    and position('](tag:' || p_source_tag_id::text || ')' in body) > 0;
  get diagnostics v_comments = row_count;

  update public.cards
  set description = replace(description, '](tag:' || p_source_tag_id::text || ')', '](tag:' || p_target_tag_id::text || ')')
  where board_id in (select b.id from public.boards b
                     where b.workspace_id = p_workspace_id)
    and position('](tag:' || p_source_tag_id::text || ')' in description) > 0;
  get diagnostics v_descriptions = row_count;

  return jsonb_build_object(
    'messages', v_messages,
    'comments', v_comments,
    'descriptions', v_descriptions);
end;
$$;

revoke execute on function public.mcp_retarget_tag_references(uuid, uuid, uuid) from public, anon;
grant  execute on function public.mcp_retarget_tag_references(uuid, uuid, uuid) to authenticated, service_role;

-- The merge op itself: 0122's definition plus the reference rewrite
-- after the source-tag delete has actually landed (a refused delete
-- raises before any text is touched, so a surviving tag never loses its
-- chips).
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
  v_ws uuid;
  v_refs jsonb;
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
  v_ws := (select t.workspace_id from public.tags t where t.id = (p_arg->>'source_tag_id')::uuid);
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
  -- the same standing-down the sanctioned purge uses).
  perform set_config('orbit.purge', 'on', true);
  delete from public.tags where id = (p_arg->>'source_tag_id')::uuid;
  -- Row count, not FOUND: the set_config calls around the delete set
  -- FOUND themselves, so the old `if not found` could never fire and a
  -- refused delete answered ok:true with the tag still standing.
  get diagnostics v_deleted = row_count;
  perform set_config('orbit.purge', '', true);
  if v_deleted = 0 then perform public.orb_raise('NOT_FOUND', 'tag not found or no access', jsonb_build_object('entity', 'tag')); end if;
  -- The delete landed: retarget every tag:<source-uuid> chip href in
  -- chat, comments and descriptions to the target id (0127). Labels
  -- stay; the merge says the old tag IS the new tag. Tombstoned rows
  -- are skipped (their mention events are write-time history, 0077).
  v_refs := public.mcp_retarget_tag_references(v_ws,
             (p_arg->>'source_tag_id')::uuid, (p_arg->>'target_tag_id')::uuid);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'target_tag_id', (p_arg->>'target_tag_id')::uuid,
    'merged_tag_id', (p_arg->>'source_tag_id')::uuid,
    'cards_moved', v_count,
    'references_rewritten', coalesce(
      (v_refs->>'messages')::int + (v_refs->>'comments')::int + (v_refs->>'descriptions')::int, 0)));

end;
$$;

revoke execute on function public.mcp_merge_tags(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_merge_tags(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
