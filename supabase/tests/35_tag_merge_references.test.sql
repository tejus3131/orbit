-- 35: merge_tags retargets tag:<uuid> chip hrefs (card #225, 0127).
--
-- The merge hard-deletes the source tag (0122's purge stand-down), and
-- tag chips live as [label](tag:<uuid>) hrefs serialized into three
-- text surfaces: board chat, card comments, card descriptions. A merge
-- says "the old tag IS the new tag", so its references follow: the href
-- retargets, the label stays as written, tombstoned rows are skipped
-- (their mention events are write-time history, 0077), and the retarget
-- itself fires the 0077 triggers so the target's capsule gains the
-- mentions. The rewrite rides a guarded SECURITY DEFINER helper —
-- message/comment bodies are author-editable only under RLS (0057), so
-- the guard (workspace owner/admin, the tier the delete just enforced)
-- is checked against the CALLER's claims — and it runs only AFTER the
-- source-tag delete has landed, so a refused merge never touches text.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(29);

-- Chat and comments as two lists, to keep the assertions readable.
create temp view board_messages with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is null;
create temp view card_comments with (security_invoker = true) as
  select m.*, public.account_of(m.author) as user_id
  from public.messages m where m.card_id is not null;
grant select, update, delete on board_messages, card_comments to anon, authenticated;

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- The MCP write, the way the edge function makes it: service_role ->
-- mcp_exec, which impersonates the PAT user before dispatch.
create function pg_temp.mcp(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('role', 'service_role', true);
  begin
    select public.mcp_exec(p_user, p_op, p_arg) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- Capture a raise AS a user (their JWT, role authenticated): the orb
-- shape, for the helper's own guard.
create function pg_temp.orb_as(p_user uuid, p_query text) returns jsonb
language plpgsql as $$
declare
  v_role   text := (select role_name from base);
  v_message  text;
  v_sqlstate text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_query;
    perform set_config('role', v_role, true);
    return jsonb_build_object('ok', true);
  exception when others then
    get stacked diagnostics v_message = MESSAGE_TEXT, v_sqlstate = RETURNED_SQLSTATE;
    perform set_config('role', v_role, true);
    return jsonb_build_object('ok', false, 'sqlstate', v_sqlstate, 'message', v_message);
  end;
end $$;

-- ── fixtures (supabase/seed.sql) ────────────────────────────────────────
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner)
-- member:   5eed0000-0000-4000-8000-000000000003 (edit on board 1)
-- ws A:     5eed0000-0000-4000-8001-00000000000a
-- board 1:  5eed0000-0000-4000-8003-000000000001 (Roadmap)
-- card 001: 5eed0000-0000-4000-8005-000000001001 (board 1, Backlog)

-- Fresh tags (seed's a*/b* ids stay untouched): src merges into tgt;
-- `other` exists only as a chip citation, never as a row.
insert into public.tags (id, workspace_id, name, description) values
  ('5eed0000-0000-4000-8006-0000000000c1', '5eed0000-0000-4000-8001-00000000000a', 'mergesrc', 'the merged source'),
  ('5eed0000-0000-4000-8006-0000000000c2', '5eed0000-0000-4000-8001-00000000000a', 'mergetgt', 'the merge target'),
  ('5eed0000-0000-4000-8006-0000000000c4', '5eed0000-0000-4000-8001-00000000000a', 'mergespare', 'for the refused member merge');

-- The source tag sits on the card, so the merge also moves its link.
insert into public.card_tags (card_id, tag_id)
values ('5eed0000-0000-4000-8005-000000001001',
        '5eed0000-0000-4000-8006-0000000000c1');

-- Chat: cites the source AND an untouched chip, label distinctive.
select ok((pg_temp.mcp('5eed0000-0000-4000-8000-000000000003', 'post_board_message',
    jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001',
                       'body', 'chat: [#msrc](tag:5eed0000-0000-4000-8006-0000000000c1) plus [#ops](tag:5eed0000-0000-4000-8006-0000000000c3)'))
   ->>'ok')::boolean, 'fixture: the citing chat message is posted');
-- A message that already cites the target — the merge must not touch it.
select ok((pg_temp.mcp('5eed0000-0000-4000-8000-000000000003', 'post_board_message',
    jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001',
                       'body', 'already: [#mtgt](tag:5eed0000-0000-4000-8006-0000000000c2)'))
   ->>'ok')::boolean, 'fixture: the target-citing message is posted');
-- A doomed message: cites the source, tombstoned before the merge.
select ok((pg_temp.mcp('5eed0000-0000-4000-8000-000000000003', 'post_board_message',
    jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001',
                       'body', 'doomed: [#msrc](tag:5eed0000-0000-4000-8006-0000000000c1)'))
   ->>'ok')::boolean, 'fixture: the doomed message is posted');
select ok((pg_temp.mcp('5eed0000-0000-4000-8000-000000000003', 'delete_board_message',
    jsonb_build_object('message_id',
      (select id from pg_temp.board_messages where body like 'doomed:%')))
   ->>'ok')::boolean, 'fixture: the doomed message is tombstoned');

-- A comment by the member citing the source, plus a doomed one.
select ok((pg_temp.mcp('5eed0000-0000-4000-8000-000000000003', 'add_comment',
    jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001',
                       'body', 'comment: [#msrc](tag:5eed0000-0000-4000-8006-0000000000c1)'))
   ->>'ok')::boolean, 'fixture: the citing comment lands');
select ok((pg_temp.mcp('5eed0000-0000-4000-8000-000000000003', 'add_comment',
    jsonb_build_object('card_id', '5eed0000-0000-4000-8005-000000001001',
                       'body', 'doomed comment: [#msrc](tag:5eed0000-0000-4000-8006-0000000000c1)'))
   ->>'ok')::boolean, 'fixture: the doomed comment lands');
select ok((pg_temp.mcp('5eed0000-0000-4000-8000-000000000003', 'delete_comment',
    jsonb_build_object('comment_id',
      (select id from pg_temp.card_comments where body like 'doomed comment:%')))
   ->>'ok')::boolean, 'fixture: the doomed comment is tombstoned');

-- The card description cites the source AND the target.
update public.cards
set description = 'desc: [#msrc](tag:5eed0000-0000-4000-8006-0000000000c1) and [#mtgt](tag:5eed0000-0000-4000-8006-0000000000c2)'
where id = '5eed0000-0000-4000-8005-000000001001';

-- A workspace-B card pastes the source's chip href into its
-- description verbatim — foreign text, not this merge's to touch.
update public.cards
set description = 'foreign: [#pasted](tag:5eed0000-0000-4000-8006-0000000000c1)'
where id = '5eed0000-0000-4000-8005-00000000b001';

select is((select count(*)::int from public.tags
           where id in ('5eed0000-0000-4000-8006-0000000000c1'::uuid,
                        '5eed0000-0000-4000-8006-0000000000c2'::uuid)), 2,
          'the fixture tags are in place');

-- ── A. the member merge is refused BEFORE any text moves ────────────────
-- A message citing the spare chip — posted BEFORE the refused merge, so
-- "untouched" below is a real claim.
select ok((pg_temp.mcp('5eed0000-0000-4000-8000-000000000003', 'post_board_message',
    jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001',
                       'body', 'spare: [#mspare](tag:5eed0000-0000-4000-8006-0000000000c4)'))
   ->>'ok')::boolean, 'fixture: the spare-citing message is posted');

-- 0122's gate: tags_delete_admin is owners/admins, so a member's merge
-- raises NOT_FOUND — and (0127's ordering) the reference rewrite, which
-- runs only after a landed delete, never fires.
select throws_ok($$
  select pg_temp.mcp('5eed0000-0000-4000-8000-000000000003', 'merge_tags',
    jsonb_build_object('source_tag_id', '5eed0000-0000-4000-8006-0000000000c4',
                       'target_tag_id', '5eed0000-0000-4000-8006-0000000000c2'))
  $$, 'P0001', 'ORB_NOT_FOUND',
  'member: the merge is refused (the delete is owners/admins)');

select is((select body from pg_temp.board_messages where body like 'spare:%'),
          'spare: [#mspare](tag:5eed0000-0000-4000-8006-0000000000c4)',
          'the refused merge left the citing message untouched');

-- ── B. the owner merge retargets every live surface ─────────────────────
create temp table merge_res on commit drop as
select pg_temp.mcp('5eed0000-0000-4000-8000-000000000001', 'merge_tags',
         jsonb_build_object('source_tag_id', '5eed0000-0000-4000-8006-0000000000c1',
                            'target_tag_id', '5eed0000-0000-4000-8006-0000000000c2')) as r;

select is((select r->>'ok' from merge_res), 'true', 'owner: the merge succeeds');
select is((select r->'data'->>'cards_moved' from merge_res), '1',
          'the card link moved to the target');
select is((select r->'data'->>'references_rewritten' from merge_res), '3',
          'three live surfaces were rewritten (chat, comment, description)');

select is((select count(*)::int from public.tags
           where id = '5eed0000-0000-4000-8006-0000000000c1'), 0,
          'the source tag is gone');
select is((select count(*)::int from public.tags
           where id = '5eed0000-0000-4000-8006-0000000000c2'), 1,
          'the target tag survives');

-- The card link followed the merge.
select is(array(select tag_id::text from public.card_tags
                where card_id = '5eed0000-0000-4000-8005-000000001001'::uuid
                  and tag_id in ('5eed0000-0000-4000-8006-0000000000c1'::uuid,
                                 '5eed0000-0000-4000-8006-0000000000c2'::uuid)),
          array['5eed0000-0000-4000-8006-0000000000c2'],
          'card_tags: the source link is now the target''s');

-- Chat: href retargeted, LABEL untouched, the other chip untouched.
select is((select body from pg_temp.board_messages where body like 'chat:%'),
          'chat: [#msrc](tag:5eed0000-0000-4000-8006-0000000000c2) plus [#ops](tag:5eed0000-0000-4000-8006-0000000000c3)',
          'chat: the source href retargeted; label and sibling chip stayed as written');

-- A message that already cited the target is byte-identical.
select is((select body from pg_temp.board_messages where body like 'already:%'),
          'already: [#mtgt](tag:5eed0000-0000-4000-8006-0000000000c2)',
          'a chip already citing the target is untouched');

-- Comment: href retargeted, label untouched.
select is((select body from pg_temp.card_comments where body like 'comment:%'),
          'comment: [#msrc](tag:5eed0000-0000-4000-8006-0000000000c2)',
          'comment: the source href retargeted, label kept');

-- Description: the source href is gone; the target chip appears twice
-- (its own citation plus the retargeted one).
select is((select position('(tag:5eed0000-0000-4000-8006-0000000000c1)' in description)
           from public.cards where id = '5eed0000-0000-4000-8005-000000001001'), 0,
          'description: no source href remains');
select is((select (length(description) - length(replace(description, '(tag:5eed0000-0000-4000-8006-0000000000c2)', '')))
             / length('(tag:5eed0000-0000-4000-8006-0000000000c2)')::int
           from public.cards where id = '5eed0000-0000-4000-8005-000000001001'), 2,
          'description: the target href count is 2 (its own + the retargeted one)');

-- The definer's UPDATEs are workspace-scoped (0127): the foreign card
-- keeps the pasted href — a merge never reaches across workspaces.
select is((select description from public.cards
           where id = '5eed0000-0000-4000-8005-00000000b001'),
          'foreign: [#pasted](tag:5eed0000-0000-4000-8006-0000000000c1)',
          'workspace B: a pasted source href is untouched (workspace-scoped UPDATEs)');

-- Tombstones are skipped: write-time history stays write-time (0077).
select ok((select body from pg_temp.board_messages where body like 'doomed:%')
            like '%(tag:5eed0000-0000-4000-8006-0000000000c1)',
          'the tombstoned message body was not rewritten');
select ok((select body from pg_temp.card_comments where body like 'doomed comment:%')
            like '%(tag:5eed0000-0000-4000-8006-0000000000c1)',
          'the tombstoned comment body was not rewritten');

-- The retarget fired the 0077 triggers: the target's capsule gained the
-- retargeted chat and comment mentions.
select ok(exists (
    select 1 from public.events e
    where e.kind = 'tag-mention' and e.entity_type = 'chat'
      and '5eed0000-0000-4000-8006-0000000000c2'::uuid = any (e.tag_ids)),
  'the target tag''s capsule gained the retargeted chat mention');
select ok(exists (
    select 1 from public.events e
    where e.kind = 'tag-mention' and e.entity_type = 'comment'
      and '5eed0000-0000-4000-8006-0000000000c2'::uuid = any (e.tag_ids)),
  'the target tag''s capsule gained the retargeted comment mention');

-- ── C. the helper's own guard, called directly ──────────────────────────
-- SECURITY DEFINER + granted to authenticated: the guard must stand on
-- its own against the CALLER's claims.
select is((select pg_temp.orb_as('5eed0000-0000-4000-8000-000000000003',
    $q$select public.mcp_retarget_tag_references(
      '5eed0000-0000-4000-8001-00000000000a',
      '5eed0000-0000-4000-8006-0000000000c4',
      '5eed0000-0000-4000-8006-0000000000c2')$q$)
   ->> 'message'),
  'ORB_FORBIDDEN',
  'member: a direct retarget call is refused (the guard reads the caller''s claims)');
select is((select pg_temp.orb_as('5eed0000-0000-4000-8000-000000000001',
    $q$select public.mcp_retarget_tag_references(
      '5eed0000-0000-4000-8001-00000000000a',
      '5eed0000-0000-4000-8006-0000000000c1',
      '5eed0000-0000-4000-8006-0000000000c3')$q$)
   ->> 'message'),
  'ORB_NOT_FOUND',
  'owner: a retarget naming a nonexistent target refuses (fail-closed)');

select * from finish();
rollback;
