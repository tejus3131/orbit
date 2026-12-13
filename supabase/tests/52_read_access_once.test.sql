-- 52: the once-per-query read rules (0146) show exactly what the access
-- rule allows (card #340). Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

insert into auth.users (id, email, raw_user_meta_data) values
  ('52000000-0000-0000-0000-000000000001', 't52-owner@example.test', '{"name":"Ola"}'),
  ('52000000-0000-0000-0000-000000000002', 't52-member@example.test', '{"name":"Mia"}'),
  ('52000000-0000-0000-0000-000000000003', 't52-outsider@example.test', '{"name":"Out"}');
insert into public.workspaces (id, name, slug) values
  ('52000000-0000-0000-0000-0000000000aa', 'T52', 't52');
select public.join_workspace('52000000-0000-0000-0000-0000000000aa', '52000000-0000-0000-0000-000000000001', 'owner');
select public.join_workspace('52000000-0000-0000-0000-0000000000aa', '52000000-0000-0000-0000-000000000002', 'member');
insert into public.boards (id, workspace_id, name, created_by) values
  ('52000000-0000-0000-0000-0000000000b1', '52000000-0000-0000-0000-0000000000aa',
   'Shared', '52000000-0000-0000-0000-000000000001'),
  ('52000000-0000-0000-0000-0000000000b2', '52000000-0000-0000-0000-0000000000aa',
   'Private', '52000000-0000-0000-0000-000000000001');
insert into public.board_access (board_id, team_id, access) values
  ('52000000-0000-0000-0000-0000000000b1',
   public.person_of('52000000-0000-0000-0000-0000000000aa',
                    '52000000-0000-0000-0000-000000000002'), 'view');
insert into public.lists (id, board_id, name, position) values
  ('52000000-0000-0000-0000-0000000000c1', '52000000-0000-0000-0000-0000000000b1', 'L', 1),
  ('52000000-0000-0000-0000-0000000000c2', '52000000-0000-0000-0000-0000000000b2', 'L', 1);
insert into public.cards (board_id, list_id, title, position, created_by) values
  ('52000000-0000-0000-0000-0000000000b1', '52000000-0000-0000-0000-0000000000c1', 'Seen', 1,
   '52000000-0000-0000-0000-000000000001'),
  ('52000000-0000-0000-0000-0000000000b2', '52000000-0000-0000-0000-0000000000c2', 'Hidden', 1,
   '52000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

select results_eq(
  $$select title from public.cards order by title$$,
  array['Seen'], 'a member reads the cards of boards shared with them only');
select is((select count(*)::int from public.lists), 1, 'and their lists only');
select is((select count(*)::int from public.tags
            where workspace_id <> '52000000-0000-0000-0000-0000000000aa'), 0,
  'no tags from other workspaces');
select ok(exists (select 1 from public.teams
                   where workspace_id = '52000000-0000-0000-0000-0000000000aa'),
  'a member reads their workspace''s teams');

select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select results_eq(
  $$select title from public.cards order by title$$,
  array['Hidden', 'Seen'], 'the owner reads both boards');

select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select is((select count(*)::int from public.cards), 0, 'an outsider reads no cards');
select is((select count(*)::int from public.teams
            where workspace_id = '52000000-0000-0000-0000-0000000000aa'), 0,
  'an outsider reads no teams');
select is((select count(*)::int from public.team_members
            where user_id <> '52000000-0000-0000-0000-000000000003'), 0,
  'an outsider reads no one else''s seats');

select * from finish();
rollback;
