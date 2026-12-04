-- 20: column and role rules held by the database (card #245, 0105):
-- refused cases for each rule and allowed cases for every legitimate
-- writer. Mia is a seeded editor of Roadmap, a plain member of workspace
-- A and an editor of the Beta board in workspace B. Olivia owns
-- workspace A, Adam admins it. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(51);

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

-- Fixtures: a board in workspace B that Mia cannot see (she is a plain
-- member there), with a card; and Mia's own chat_seen row.
insert into public.boards (id, workspace_id, name, owner_id)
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

-- ── workspace_members: the owner tier is owner-managed ──────────────────
reset role;
select pg_temp.act_as('admin');
set local role authenticated;

select throws_ok(
  $q$update public.workspace_members set role = 'owner'
      where workspace_id = (select v from ids where k = 'ws')
        and user_id = (select v from ids where k = 'admin')$q$,
  '42501', 'workspace_members.role owner-tier changes are made by a workspace owner',
  'an admin cannot promote themselves to owner');
select throws_ok(
  $q$update public.workspace_members set role = 'member'
      where workspace_id = (select v from ids where k = 'ws')
        and user_id = (select v from ids where k = 'owner')$q$,
  '42501', 'workspace_members.role owner-tier changes are made by a workspace owner',
  'an admin cannot demote the workspace owner');
select is(pg_temp.affected(
  $q$update public.workspace_members set role = 'admin'
      where workspace_id = (select v from ids where k = 'ws')
        and user_id = (select v from ids where k = 'member')$q$),
  1, 'an admin still manages the admin tier');
select is((select role from public.workspace_members
           where workspace_id = (select v from ids where k = 'ws')
             and user_id = (select v from ids where k = 'member')),
  'admin', 'the promotion landed');
select is(pg_temp.affected(
  $q$update public.workspace_members set role = 'member'
      where workspace_id = (select v from ids where k = 'ws')
        and user_id = (select v from ids where k = 'member')$q$),
  1, 'an admin still demotes within their tiers');

-- ── the web path: an owner manages the owner tier and the handover ─────
reset role;
select pg_temp.act_as('owner');
set local role authenticated;

select is(pg_temp.affected(
  $q$update public.workspace_members set role = 'owner'
      where workspace_id = (select v from ids where k = 'ws')
        and user_id = (select v from ids where k = 'member')$q$),
  1, 'a workspace owner promotes a member to owner');
select is(pg_temp.affected(
  $q$update public.workspace_members set role = 'member'
      where workspace_id = (select v from ids where k = 'ws')
        and user_id = (select v from ids where k = 'member')$q$),
  1, 'a workspace owner demotes that owner again');

-- the ownership handover (updateMemberRole / leaveWorkspace): owner_id
-- moves to another owner, under the owner's own JWT.
select is(pg_temp.affected(
  $q$update public.workspace_members set role = 'owner'
      where workspace_id = (select v from ids where k = 'ws')
        and user_id = (select v from ids where k = 'admin')$q$),
  1, 'the owner promotes the admin first');
select is(pg_temp.affected(
  $q$update public.workspaces set owner_id = (select v from ids where k = 'admin')
      where id = (select v from ids where k = 'ws')$q$),
  1, 'a workspace owner moves workspaces.owner_id to another owner');
select is((select owner_id from public.workspaces where id = (select v from ids where k = 'ws')),
  (select v from ids where k = 'admin'), 'the handover landed');

-- ── workspaces.owner_id: an admin cannot take the pointer ──────────────
reset role;
select pg_temp.act_as('owner');
set local role authenticated;

select is(pg_temp.affected(
  $q$update public.workspace_members set role = 'admin'
      where workspace_id = (select v from ids where k = 'ws')
        and user_id = (select v from ids where k = 'admin')$q$),
  1, 'the owner demotes the promoted admin back to admin');

reset role;
select pg_temp.act_as('admin');
set local role authenticated;

select throws_ok(
  $q$update public.workspaces set owner_id = (select v from ids where k = 'owner')
      where id = (select v from ids where k = 'ws')$q$,
  '42501', 'workspaces.owner_id can only be changed by a workspace owner',
  'an admin cannot move the workspaces.owner_id pointer');
select is(pg_temp.affected(
  $q$update public.workspaces set invite_domains = '{example.test}'
      where id = (select v from ids where k = 'ws')$q$),
  1, 'the same admin still edits workspace settings');

-- ── a plain member changes nothing here (the USING clause filters) ────
reset role;
select pg_temp.act_as('member');
set local role authenticated;

select is(pg_temp.affected(
  $q$update public.workspace_members set role = 'owner'
      where workspace_id = (select v from ids where k = 'ws')$q$),
  0, 'a plain member cannot change roles at all');

-- ── the maintenance path keeps its write (the fixtures rely on it) ────
reset role;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select is(pg_temp.affected(
  $q$update public.workspace_members set role = 'member'
      where workspace_id = (select v from ids where k = 'ws')
        and user_id = (select v from ids where k = 'admin')$q$),
  1, 'a maintenance role with no acting user keeps the tier write');
select is(pg_temp.affected(
  $q$update public.workspaces set owner_id = (select v from ids where k = 'owner')
      where id = (select v from ids where k = 'ws')$q$),
  1, 'and keeps the owner_id handover write too');
select is((select owner_id from public.workspaces where id = (select v from ids where k = 'ws')),
  (select v from ids where k = 'owner'), 'owner_id is back where it started');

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
  $q$update public.notifications set user_id = (select v from ids where k = 'owner')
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
insert into public.workspace_members (workspace_id, user_id, role)
values ('5eed0000-0000-4000-8001-00000000000b',
        (select v from ids where k = 'owner'), 'admin');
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

-- ── workspace_members: the owner tier on insert, update and delete ──────
-- Earlier cases left Adam a plain member; seat him as admin again.
reset role;
select pg_temp.act_as('owner');
set local role authenticated;
select is(pg_temp.affected(
  $q$update public.workspace_members set role = 'admin'
      where workspace_id = '5eed0000-0000-4000-8001-00000000000a'
        and user_id = '5eed0000-0000-4000-8000-000000000002'$q$),
  1, 'the owner seats an admin');

reset role;
select pg_temp.act_as('admin');
set local role authenticated;

select throws_ok(
  $q$insert into public.workspace_members (workspace_id, user_id, role)
      values ('5eed0000-0000-4000-8001-00000000000a',
              '5eed0000-0000-4000-8000-000000000006', 'owner')$q$,
  '42501', 'workspace_members.role owner-tier changes are made by a workspace owner',
  'an admin cannot add an owner');
select throws_ok(
  $q$delete from public.workspace_members
      where workspace_id = '5eed0000-0000-4000-8001-00000000000a'
        and user_id = '5eed0000-0000-4000-8000-000000000001'$q$,
  '42501', 'workspace_members.role owner-tier changes are made by a workspace owner',
  'an admin cannot remove an owner');
select throws_ok(
  $q$update public.workspace_members
        set user_id = '5eed0000-0000-4000-8000-000000000006'
      where workspace_id = '5eed0000-0000-4000-8001-00000000000a'
        and user_id = '5eed0000-0000-4000-8000-000000000001'$q$,
  '42501', 'workspace_members.role owner-tier changes are made by a workspace owner',
  'an admin cannot hand an owner seat to someone else');
select is(pg_temp.affected(
  $q$insert into public.workspace_members (workspace_id, user_id, role)
      values ('5eed0000-0000-4000-8001-00000000000a',
              '5eed0000-0000-4000-8000-000000000006', 'member')$q$),
  1, 'an admin still adds a member');
select is(pg_temp.affected(
  $q$delete from public.workspace_members
      where workspace_id = '5eed0000-0000-4000-8001-00000000000a'
        and user_id = '5eed0000-0000-4000-8000-000000000006'$q$),
  1, 'an admin still removes a member');

reset role;
select pg_temp.act_as('owner');
set local role authenticated;
select is(pg_temp.affected(
  $q$insert into public.workspace_members (workspace_id, user_id, role)
      values ('5eed0000-0000-4000-8001-00000000000a',
              '5eed0000-0000-4000-8000-000000000006', 'owner')$q$),
  1, 'an owner adds a co-owner');
select is(pg_temp.affected(
  $q$delete from public.workspace_members
      where workspace_id = '5eed0000-0000-4000-8001-00000000000a'
        and user_id = '5eed0000-0000-4000-8000-000000000006'$q$),
  1, 'an owner removes a co-owner');

select lives_ok(
  $q$insert into public.workspaces (id, name, slug, owner_id)
      values ('5eed0000-0000-4000-8001-0000000000d1', 'Guard probe', 'guard-probe',
              '5eed0000-0000-4000-8000-000000000001')$q$,
  'creating a workspace still works');
select is(pg_temp.affected(
  $q$insert into public.workspace_members (workspace_id, user_id, role)
      values ('5eed0000-0000-4000-8001-0000000000d1',
              '5eed0000-0000-4000-8000-000000000001', 'owner')$q$),
  1, 'its creator takes the first owner seat');
select is(pg_temp.affected(
  $q$delete from public.workspaces where id = '5eed0000-0000-4000-8001-0000000000d1'$q$),
  1, 'deleting a workspace still cascades through the owner seat');

reset role;
select * from finish();
rollback;
