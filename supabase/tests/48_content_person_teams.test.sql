-- 48: content and history point at person teams (card #340, ADR-0031).
--
-- The rules under test: a "who did it" column written with an account id
-- stores that workspace's person team; the team keeps the name after the
-- account is gone; assigning a group reaches its seats. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

insert into auth.users (id, email, raw_user_meta_data) values
  ('48000000-0000-0000-0000-000000000001', 't48-owner@example.test', '{"name":"Ola"}'),
  ('48000000-0000-0000-0000-000000000002', 't48-member@example.test', '{"name":"Mia"}');
insert into public.workspaces (id, name, slug, owner_id) values
  ('48000000-0000-0000-0000-0000000000aa', 'T48', 't48',
   '48000000-0000-0000-0000-000000000001');
insert into public.workspace_members (workspace_id, user_id, role) values
  ('48000000-0000-0000-0000-0000000000aa', '48000000-0000-0000-0000-000000000001', 'owner')
on conflict do nothing;
insert into public.workspace_members (workspace_id, user_id, role) values
  ('48000000-0000-0000-0000-0000000000aa', '48000000-0000-0000-0000-000000000002', 'member');
insert into public.boards (id, workspace_id, name, owner_id) values
  ('48000000-0000-0000-0000-0000000000b1', '48000000-0000-0000-0000-0000000000aa',
   'B48', '48000000-0000-0000-0000-000000000001');
insert into public.lists (id, board_id, name, position) values
  ('48000000-0000-0000-0000-0000000000c1', '48000000-0000-0000-0000-0000000000b1', 'L', 1);
insert into public.cards (id, board_id, list_id, title, position, created_by) values
  ('48000000-0000-0000-0000-0000000000d1', '48000000-0000-0000-0000-0000000000b1',
   '48000000-0000-0000-0000-0000000000c1', 'C', 1, '48000000-0000-0000-0000-000000000001');

create temp table people on commit drop as
select public.person_of('48000000-0000-0000-0000-0000000000aa',
                        '48000000-0000-0000-0000-000000000001') as ola,
       public.person_of('48000000-0000-0000-0000-0000000000aa',
                        '48000000-0000-0000-0000-000000000002') as mia;

select is(
  (select created_by from public.cards where id = '48000000-0000-0000-0000-0000000000d1'),
  (select ola from people), 'a card stores its creator as a person team');
select is(
  public.account_of((select mia from people)),
  '48000000-0000-0000-0000-000000000002'::uuid, 'a person team leads back to its account');

insert into public.teams (id, workspace_id, name) values
  ('48000000-0000-0000-0000-0000000000e1', '48000000-0000-0000-0000-0000000000aa', 'Crew');
insert into public.team_members (team_id, user_id, role) values
  ('48000000-0000-0000-0000-0000000000e1', '48000000-0000-0000-0000-000000000002', 'member');
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok(
  $$insert into public.card_assignees (card_id, team_id, board_id) values
    ('48000000-0000-0000-0000-0000000000d1', '48000000-0000-0000-0000-0000000000e1',
     '48000000-0000-0000-0000-0000000000b1')$$,
  'a group team can be assigned');
select is(
  (select count(*)::int from public.parse_mentions(
     '[x](user:48000000-0000-0000-0000-000000000002)')),
  0, 'user: is no longer a mention');

delete from public.workspace_members
 where workspace_id = '48000000-0000-0000-0000-0000000000aa'
   and user_id = '48000000-0000-0000-0000-000000000002';
select set_config('request.jwt.claims', '', true);
delete from public.profiles where id = '48000000-0000-0000-0000-000000000002';
select is(
  (select name from public.teams where id = (select mia from people)),
  'Mia', 'the person team keeps the name after the account is gone');
select is(public.account_of((select mia from people)), null::uuid,
  'and no longer leads to an account');

select * from finish();
rollback;
