-- 20: column and role rules held by the database (card #245, 0105):
-- refused cases for each rule and allowed cases for every legitimate
-- writer. Mia is a seeded editor of Roadmap, a plain member of workspace
-- A and an editor of the Beta board in workspace B. Olivia owns
-- workspace A, Adam admins it. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

-- Rows a write touched: an RLS-filtered UPDATE fails silently.
create function pg_temp.affected(p_sql text) returns int language plpgsql as $$
declare n int;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function pg_temp.affected(text) to service_role, authenticated;

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('owner',   '5eed0000-0000-4000-8000-000000000001'),
  ('admin',   '5eed0000-0000-4000-8000-000000000002'),
  ('member',  '5eed0000-0000-4000-8000-000000000003'),
  ('viewer',  '5eed0000-0000-4000-8000-000000000004'),
  ('ws',      '5eed0000-0000-4000-8001-00000000000a'),
  ('roadmap', '5eed0000-0000-4000-8003-000000000001'),
  ('announce','5eed0000-0000-4000-8003-000000000004'),
  ('beta',    '5eed0000-0000-4000-8003-00000000000b'),
  ('list1',   '5eed0000-0000-4000-8004-000000000011'),
  ('list2',   '5eed0000-0000-4000-8004-000000000012'),
  ('betalist','5eed0000-0000-4000-8004-0000000000b1'),
  ('card1',   '5eed0000-0000-4000-8005-000000001001'),
  ('msg3',    '5eed0000-0000-4000-8008-000000000003'),
  ('comment2','5eed0000-0000-4000-8009-000000000002'),
  ('notif1',  '5eed0000-0000-4000-800a-0000000000a1');
grant select on ids to service_role, authenticated;

create function pg_temp.act_as(p_key text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', (select v from ids where k = p_key), 'role', 'authenticated')::text, true);
$$;

-- mcp_exec as a legacy (unscoped) connection of p_who. It flips the
-- role to authenticated, so restore the session role after every call.
create function pg_temp.mcp(p_who text, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec((select v from ids where k = p_who), p_op, p_arg, null, null, null) into r;
  reset role;
  return r;
end $$;
grant execute on function pg_temp.mcp(text, text, jsonb) to service_role, authenticated;

-- The web calls the role op itself; it is not an agent op.
create function pg_temp.role_op(p_who text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  perform pg_temp.act_as(p_who);
  set local role authenticated;
  select public.mcp_update_member_role((select v from ids where k = p_who), p_arg) into r;
  reset role;
  return r;
end $$;

-- Fixtures: a board in workspace B that Mia cannot see (she is a plain
-- member there), with a card; and Mia's own chat_seen row.
insert into public.boards (id, workspace_id, name, created_by)
values ('5eed0000-0000-4000-8003-0000000000c1',
        '5eed0000-0000-4000-8001-00000000000b', 'Probe C',
        '5eed0000-0000-4000-8000-000000000006');
insert into public.lists (id, board_id, name, position)
values ('5eed0000-0000-4000-8004-0000000000c1',
        '5eed0000-0000-4000-8003-0000000000c1', 'Probe C list', 100);
insert into public.cards (id, board_id, list_id, title, created_by)
values ('5eed0000-0000-4000-8005-00000000c001',
        '5eed0000-0000-4000-8003-0000000000c1',
        '5eed0000-0000-4000-8004-0000000000c1', 'Probe C card',
        '5eed0000-0000-4000-8000-000000000006');
insert into public.chat_seen (user_id, scope_type, scope_id, seen_at)
values ('5eed0000-0000-4000-8000-000000000003', 'board',
        '5eed0000-0000-4000-8003-000000000001', now());

-- ── lists: a board editor cannot move a list to another board ──────────
select pg_temp.act_as('member');
set local role authenticated;

select throws_ok(
  $q$update public.lists set board_id = (select v from ids where k = 'beta')
      where id = (select v from ids where k = 'list1')$q$,
  '42501', 'lists.board_id cannot change',
  'an editor cannot move a list to another board they edit');
-- Either backstop can refuse this one first — the trigger or the
-- policy's new-row check — so pin the refusal, not the message.
-- (throws_ok's two-argument form matches the SQLSTATE alone.)
select throws_ok(
  $q$update public.lists set board_id = (select v from ids where k = 'announce')
      where id = (select v from ids where k = 'list1')$q$,
  42501);
select is(pg_temp.affected(
  $q$update public.lists set name = 'Guarded list'
      where id = (select v from ids where k = 'list1')$q$),
  1, 'the same editor can still rename the list');

-- ── board_messages: an author cannot move a message into another chat ──
select throws_ok(
  $q$update public.board_messages set board_id = (select v from ids where k = 'announce')
      where id = (select v from ids where k = 'msg3')$q$,
  '42501', 'board_messages.board_id cannot change',
  'an author cannot move a message into a chat they may only view');
select throws_ok(
  $q$update public.board_messages set board_id = (select v from ids where k = 'beta')
      where id = (select v from ids where k = 'msg3')$q$,
  '42501', 'board_messages.board_id cannot change',
  'an author cannot move a message into a chat on a board they edit either');
select throws_ok(
  $q$update public.board_messages set user_id = (select v from ids where k = 'owner')
      where id = (select v from ids where k = 'msg3')$q$,
  '42501', 'new row violates row-level security policy for table "board_messages"',
  'an author cannot change a message''s author (the policy already refused the new row)');
select is(pg_temp.affected(
  $q$update public.board_messages set body = 'pgtap guard probe', edited_at = now()
      where id = (select v from ids where k = 'msg3')$q$),
  1, 'the same author can still edit the body');

-- ── workspace roles: clients write none of it, the ops hold the tiers ───
reset role;
select pg_temp.act_as('admin');
set local role authenticated;

select throws_ok(
  $q$select public.set_workspace_role((select v from ids where k = 'ws'), (select v from ids where k = 'admin'), 'owner')$q$,
  '42501', 'permission denied for function set_workspace_role',
  'no client calls the role writer directly');
select throws_ok(
  $q$update public.workspace_members set role = 'owner'
      where workspace_id = (select v from ids where k = 'ws')$q$,
  '55000', 'cannot update view "workspace_members"',
  'the membership view is read-only');

reset role;
select throws_like(
  $q$select pg_temp.role_op('admin',
    jsonb_build_object('workspace_id', (select v from ids where k = 'ws'),
      'user_id', (select v from ids where k = 'viewer'), 'role', 'owner'))$q$,
  'ORB_FORBIDDEN', 'an admin cannot make an owner');
select throws_like(
  $q$select pg_temp.role_op('admin',
    jsonb_build_object('workspace_id', (select v from ids where k = 'ws'),
      'user_id', (select v from ids where k = 'owner'), 'role', 'member'))$q$,
  'ORB_FORBIDDEN', 'an admin cannot demote the workspace owner');
select is(pg_temp.role_op('admin',
    jsonb_build_object('workspace_id', (select v from ids where k = 'ws'),
      'user_id', (select v from ids where k = 'viewer'), 'role', 'admin')) ->> 'ok',
  'true', 'an admin still manages the admin tier');
select is((select role from public.workspace_members
           where workspace_id = (select v from ids where k = 'ws')
             and user_id = (select v from ids where k = 'viewer')),
  'admin', 'the promotion landed');
select is(pg_temp.role_op('admin',
    jsonb_build_object('workspace_id', (select v from ids where k = 'ws'),
      'user_id', (select v from ids where k = 'viewer'), 'role', 'member')) ->> 'ok',
  'true', 'an admin still demotes within their tiers');
select throws_like(
  $q$select pg_temp.role_op('member',
    jsonb_build_object('workspace_id', (select v from ids where k = 'ws'),
      'user_id', (select v from ids where k = 'admin'), 'role', 'member'))$q$,
  'ORB_FORBIDDEN', 'a plain member cannot change roles at all');
select is(pg_temp.role_op('owner',
    jsonb_build_object('workspace_id', (select v from ids where k = 'ws'),
      'user_id', (select v from ids where k = 'viewer'), 'role', 'owner')) ->> 'ok',
  'true', 'a workspace owner promotes a member to owner');
select is(pg_temp.role_op('owner',
    jsonb_build_object('workspace_id', (select v from ids where k = 'ws'),
      'user_id', (select v from ids where k = 'viewer'), 'role', 'member')) ->> 'ok',
  'true', 'a workspace owner demotes that owner again');

select pg_temp.act_as('admin');
set local role authenticated;
select is(pg_temp.affected(
  $q$update public.workspaces set invite_domains = '{example.test}'
      where id = (select v from ids where k = 'ws')$q$),
  1, 'an admin still edits workspace settings');

-- ── shapes the schema already holds, pinned so they stay ────────────────
select pg_temp.act_as('member');
set local role authenticated;

select throws_ok(
  $q$update public.card_comments set card_id = '5eed0000-0000-4000-8005-00000000c001'
      where id = (select v from ids where k = 'comment2')$q$,
  '42501', 'card_comments.card_id cannot change',
  'a comment author cannot retarget the comment at a card they cannot see');
select throws_ok(
  $q$update public.card_comments set card_id = '5eed0000-0000-4000-8005-00000000b001'
      where id = (select v from ids where k = 'comment2')$q$,
  '42501', 'card_comments.card_id cannot change',
  'a comment author cannot move the comment to a card on a board they edit either');
select throws_ok(
  $q$update public.card_comments set user_id = (select v from ids where k = 'owner')
      where id = (select v from ids where k = 'comment2')$q$,
  '42501', 'new row violates row-level security policy for table "card_comments"',
  'a comment author cannot change the comment''s author (the policy already refused the new row)');
select is(pg_temp.affected(
  $q$update public.card_comments set body = 'pgtap guard probe', edited_at = now()
      where id = (select v from ids where k = 'comment2')$q$),
  1, 'the same author can still edit the comment');
select throws_ok(
  $q$update public.cards set board_id = (select v from ids where k = 'beta')
      where id = (select v from ids where k = 'card1')$q$,
  'P0001', 'cards.board_id is immutable once set — a move would strand every child row''s denormalized scope (card #126)',
  'a card still cannot change boards (0095)');
select throws_ok(
  $q$update public.cards set list_id = (select v from ids where k = 'betalist')
      where id = (select v from ids where k = 'card1')$q$,
  'P0001', 'card list does not belong to card board',
  'a card still cannot move to a list on another board (0046)');
select is(pg_temp.affected(
  $q$update public.cards set list_id = (select v from ids where k = 'list2')
      where id = (select v from ids where k = 'card1')$q$),
  1, 'a card still moves between lists of its own board');
select throws_ok(
  $q$update public.notifications set account_id = (select v from ids where k = 'owner')
      where id = (select v from ids where k = 'notif1')$q$,
  '42501', 'new row violates row-level security policy for table "notifications"',
  'a notification stays its owner''s (the policy already refused the new row)');
select throws_ok(
  $q$update public.chat_seen set user_id = (select v from ids where k = 'owner')
      where user_id = (select v from ids where k = 'member')$q$,
  '42501', 'new row violates row-level security policy for table "chat_seen"',
  'a seen marker stays its owner''s (the policy already refused the new row)');

-- ── the MCP path, called the way the edge function calls it ─────────────
reset role;

select is(pg_temp.mcp('member', 'update_list',
  jsonb_build_object('list_id', (select v from ids where k = 'list1'), 'name', 'MCP rename'))->>'ok',
  'true', 'MCP: an editor still renames a list');
select is(pg_temp.mcp('member', 'edit_board_message',
  jsonb_build_object('message_id', (select v from ids where k = 'msg3'), 'body', 'MCP edit'))->>'ok',
  'true', 'MCP: an author still edits a chat message');
select is(pg_temp.mcp('member', 'edit_comment',
  jsonb_build_object('comment_id', (select v from ids where k = 'comment2'), 'body', 'MCP edit'))->>'ok',
  'true', 'MCP: an author still edits a comment');
select is((select name from public.lists where id = (select v from ids where k = 'list1')),
  'MCP rename', 'the MCP list write landed');

-- ── tags: a tag's workspace never changes (0092's rule, held for tags) ──
-- Fixture: Olivia owns ws A; grant her admin of ws B the way a
-- maintainer would, so the USING expression would admit the new row
-- in either workspace.
reset role;
select public.join_workspace('5eed0000-0000-4000-8001-00000000000b', (select v from ids where k = 'owner'), 'admin');
select pg_temp.act_as('owner');
set local role authenticated;

select throws_ok(
  $q$update public.tags set workspace_id = '5eed0000-0000-4000-8001-00000000000b'
      where id = '5eed0000-0000-4000-8006-0000000000a3'$q$,
  '42501', 'tags.workspace_id cannot change',
  'an admin of both workspaces still cannot move a tag between them');
select is(pg_temp.affected(
  $q$update public.tags set name = 'probe'
      where id = '5eed0000-0000-4000-8006-0000000000a3'$q$),
  1, 'the same admin still renames the tag');

reset role;
select is(pg_temp.mcp('owner', 'rename_tag',
  jsonb_build_object('tag_id', '5eed0000-0000-4000-8006-0000000000a3', 'name', 'mcptag'))->>'ok',
  'true', 'MCP: a workspace owner still renames a tag');

-- ── workspace creation and deletion ─────────────────────────────────────
reset role;
select pg_temp.act_as('owner');
set local role authenticated;

select throws_ok(
  $q$select public.join_workspace('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000006', 'owner')$q$,
  '42501', 'permission denied for function join_workspace',
  'no client seats anyone directly');
select lives_ok(
  $q$select public.create_workspace('Guard probe', 'guard-probe')$q$,
  'creating a workspace still works');
select is((select m.role from public.workspace_members m
             join public.workspaces w on w.id = m.workspace_id
            where w.slug = 'guard-probe'
              and m.user_id = '5eed0000-0000-4000-8000-000000000001'),
  'owner', 'its creator takes the first owner seat');
select is(pg_temp.affected(
  $q$delete from public.workspaces where slug = 'guard-probe'$q$),
  1, 'deleting a workspace still cascades through the owner seat');

reset role;
select * from finish();
rollback;
