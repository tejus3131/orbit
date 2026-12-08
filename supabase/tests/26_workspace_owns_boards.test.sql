-- 26: the workspace owns its boards; access requires membership (card
-- #250, ADR-0024).
--
-- The rule under test: a person relates to a board only through
-- membership of its workspace. Every right — read, edit, delete, the
-- mention fan-out — starts with the membership precondition, whatever
-- the creator pointer, a board_access row or a team seat say. When a
-- membership ends (leave, removal, account deletion), the boards the
-- person created pass to the workspace's owner; nothing comes back on
-- re-join. Deleting a profile keeps the boards.
--
-- Like suite 22, TIN rows are written the way the app writes (PostgREST:
-- role authenticated under the caller's JWT), and fixtures no app flow
-- can produce anymore (a board whose creator pointer names a non-member)
-- are written directly by the session's role, the way the seed writes.
-- Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(50);

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write: PostgREST runs role authenticated under the
-- caller's JWT; the server fn passes its own user id, and the op pins
-- the two together (mcp_caller_ok).
create function pg_temp.web(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute format('select public.%I(%L, %L)', p_op, p_user, p_arg::text) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- One statement under the app's role and the user's JWT (the web pattern
-- for statements that are not ops).
create function pg_temp.as(p_user uuid, p_sql text) returns void
language plpgsql as $$
declare
  v_role text := (select role_name from base);
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  -- No JWT may leak past the impersonation: the raw maintenance
  -- statements below would otherwise act under the last caller's id.
  perform set_config('request.jwt.claims', '', true);
end $$;

-- One scalar SELECT under the app's role and the user's JWT.
create function pg_temp.val(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r text;
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;

-- ── fixtures (supabase/seed.sql) ─────────────────────────────────
-- owner:    5eed0000-0000-4000-8000-000000000001 (ws A owner, holds its owner_id)
-- admin:    5eed0000-0000-4000-8000-000000000002 (ws A admin, owns Platform …-02)
-- member:   5eed0000-0000-4000-8000-000000000003 (Mia: ws A member + ws B member,
--           Platform team admin; Roadmap/Private/Announcements overrides)
-- viewer:   5eed0000-0000-4000-8000-000000000004 (Vic: ws A member)
-- outsider: 5eed0000-0000-4000-8000-000000000005 (no workspace at all)
-- beta:     5eed0000-0000-4000-8000-000000000006 (ws B owner, sole)
-- ws A:     5eed0000-0000-4000-8001-00000000000a (Seed Alpha)
-- ws B:     5eed0000-0000-4000-8001-00000000000b (Seed Beta)
-- boards A: 8003-…-01 Roadmap · -02 Platform (team-granted) · -03 Private ·
--           -04 Announcements; ws B board: 8003-…-0b (Bea's)
-- team:     5eed0000-0000-4000-8002-000000000001 (Platform, ws A; edit on …-02)

-- The rule's counter-fixture, no app flow can write it anymore: Otto
-- (no workspace at all) carries a creator pointer, a personal override
-- and a team seat. The session's role writes it, the way the seed
-- writes — INSERT is not a guarded transition (the guard is 0093's
-- BEFORE UPDATE), and the backfill section below is what moves such a
-- row once it exists.
insert into public.boards (id, name, workspace_id, owner_id, description)
values ('5eed0000-0000-4000-8003-000000000005'::uuid, 'Stowaway',
        '5eed0000-0000-4000-8001-00000000000a'::uuid,
        '5eed0000-0000-4000-8000-000000000005'::uuid,
        'Owned by someone who is not a member');
insert into public.board_access (board_id, user_id, access)
values ('5eed0000-0000-4000-8003-000000000001'::uuid,
        '5eed0000-0000-4000-8000-000000000005'::uuid, 'edit');
insert into public.team_members (team_id, user_id, role)
values ('5eed0000-0000-4000-8002-000000000001'::uuid,
        '5eed0000-0000-4000-8000-000000000005'::uuid, 'member');
insert into public.chat_prefs (user_id, scope_type, scope_id, level)
values ('5eed0000-0000-4000-8000-000000000005'::uuid, 'board',
        '5eed0000-0000-4000-8003-000000000001'::uuid, 'all'),
       ('5eed0000-0000-4000-8000-000000000004'::uuid, 'board',
        '5eed0000-0000-4000-8003-000000000001'::uuid, 'all');

-- ── the precondition: a non-member gets NULL, whatever the rows say ──────

select is(pg_temp.val('5eed0000-0000-4000-8000-000000000005'::uuid,
         $$select public.user_board_access('5eed0000-0000-4000-8003-000000000001'::uuid)$$),
         null,
         'rls: a personal override is inert without membership');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000005'::uuid,
         $$select public.user_board_access('5eed0000-0000-4000-8003-000000000002'::uuid)$$),
         null,
         'rls: a team seat is inert without membership');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000005'::uuid,
         $$select public.user_board_access('5eed0000-0000-4000-8003-000000000005'::uuid)$$),
         null,
         'rls: the creator pointer is inert without membership');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000005'::uuid,
         $$select count(*)::text from public.boards$$),
         '0',
         'rls: a non-member sees no boards');
select pg_temp.as('5eed0000-0000-4000-8000-000000000005'::uuid,
  $$update public.boards set name = 'Stolen'
     where id = '5eed0000-0000-4000-8003-000000000005'::uuid$$);
select is((select name from public.boards
            where id = '5eed0000-0000-4000-8003-000000000005'::uuid), 'Stowaway',
         'rls: a non-member''s update writes nothing');
select pg_temp.as('5eed0000-0000-4000-8000-000000000005'::uuid,
  $$delete from public.boards where id = '5eed0000-0000-4000-8003-000000000005'::uuid$$);
select is((select count(*)::int from public.boards
            where id = '5eed0000-0000-4000-8003-000000000005'::uuid), 1,
         'rls: a non-member''s delete removes nothing');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000002'::uuid,
         $$select public.user_board_access_for('5eed0000-0000-4000-8003-000000000001'::uuid,
                                               '5eed0000-0000-4000-8000-000000000005'::uuid)$$),
         null,
         'rls: the recipient-side ladder agrees — the override grants a non-member nothing');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000001'::uuid,
         $$select public.user_board_access_for('5eed0000-0000-4000-8003-000000000005'::uuid,
                                               '5eed0000-0000-4000-8000-000000000005'::uuid)$$),
         null,
         'rls: the recipient-side ladder agrees — the pointer grants a non-member nothing');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000001'::uuid,
         $$select public.chat_audience_level('5eed0000-0000-4000-8003-000000000001'::uuid,
                                             null,
                                             '5eed0000-0000-4000-8000-000000000005'::uuid)$$),
         null,
         'chat: a non-member is outside the audience, saved pref or not');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000001'::uuid,
         $$select public.chat_audience_level('5eed0000-0000-4000-8003-000000000001'::uuid,
                                             null,
                                             '5eed0000-0000-4000-8000-000000000004'::uuid)$$),
         'all',
         'chat: a member''s saved level still resolves (the ladder stands for members)');

-- ── the mention fan-out: the audience is who the ladder says it is ────────

-- Otto is a former member here: their person team stays, their seat does not.
insert into public.workspace_members (workspace_id, user_id, role)
  values ('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000005', 'member');
delete from public.workspace_members
  where workspace_id = '5eed0000-0000-4000-8001-00000000000a' and user_id = '5eed0000-0000-4000-8000-000000000005';
create temp table mention_card on commit drop as
  select id from public.cards
   where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
   order by id limit 1;
update public.cards
   set description = 'ping [Otto](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000005') || ') and [Vic](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004') || ')'
 where id = (select id from mention_card);
create temp table mention_result on commit drop as
  select pg_temp.val('5eed0000-0000-4000-8000-000000000001'::uuid,
    format('select public.notify_card_description_mentions(%L::uuid)::text',
           (select id from mention_card))) as r;
select is((select jsonb_array_length(r::jsonb) from mention_result), 1,
         'mention: only the member is in the notified set');
select is((select count(*)::int from public.notifications n
            where n.kind = 'mention'
              and n.board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000005'::uuid), 0,
         'mention: a non-member is never notified, whatever their rows say');
select is((select count(*)::int from public.notifications n
            where n.kind = 'mention'
              and n.board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
              and n.user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 1,
         'mention: the member with the view override is notified');

-- ── the backfill: a board whose creator is not a member passes over ──────

-- 0112's own backfill statement, replayed for the counter-fixture above
-- (the migration ran it; the session's role is the same role the
-- migration runs as, and the flag window is the guard's allowance).
select set_config('orbit.board_owner_handover', 'on', true);
update public.boards b
   set owner_id = w.owner_id
  from public.workspaces w
 where b.workspace_id = w.id
   and not exists (
     select 1 from public.workspace_members wm
     where wm.workspace_id = b.workspace_id and wm.user_id = b.owner_id
   );
select set_config('orbit.board_owner_handover', '', true);
select is((select owner_id from public.boards
            where id = '5eed0000-0000-4000-8003-000000000005'::uuid),
          '5eed0000-0000-4000-8000-000000000001'::uuid,
         'backfill: a board whose creator is not a member passes to the workspace owner');
select is((select owner_id from public.boards
            where id = '5eed0000-0000-4000-8003-000000000002'::uuid),
          '5eed0000-0000-4000-8000-000000000002'::uuid,
         'backfill: a member''s creator pointer stays where it is');

-- ── the cleanup: relations exist only for members ────────────────────────

-- 0112's own cleanup statements, replayed for the counter-fixture above.
delete from public.board_access ba
using public.boards b
where b.id = ba.board_id
  and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = b.workspace_id and wm.user_id = ba.user_id
  );
delete from public.team_members tm
using public.teams t
where t.id = tm.team_id
  and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = t.workspace_id and wm.user_id = tm.user_id
  );
select is((select count(*)::int from public.board_access
            where user_id = '5eed0000-0000-4000-8000-000000000005'::uuid), 0,
         'cleanup: a non-member''s overrides are removed');
select is((select count(*)::int from public.team_members
            where user_id = '5eed0000-0000-4000-8000-000000000005'::uuid), 0,
         'cleanup: a non-member''s team seats are removed');
select is((select access from public.board_access
            where board_id = '5eed0000-0000-4000-8003-000000000001'::uuid
              and user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 'view',
         'cleanup: a member''s override stays');

-- ── the column guard: only the handover moves owner_id ───────────────────

select throws_like(
  $q$select pg_temp.as('5eed0000-0000-4000-8000-000000000001'::uuid,
         $sql$update public.boards
             set owner_id = '5eed0000-0000-4000-8000-000000000002'::uuid
           where id = '5eed0000-0000-4000-8003-000000000001'::uuid$sql$)$q$,
  'boards.owner_id cannot change',
  'guard: a workspace owner cannot move the creator pointer');
select pg_temp.as('5eed0000-0000-4000-8000-000000000001'::uuid,
  $$select set_config('orbit.board_owner_handover', 'on', true)$$);
select throws_like(
  $q$select pg_temp.as('5eed0000-0000-4000-8000-000000000001'::uuid,
         $sql$update public.boards
             set owner_id = '5eed0000-0000-4000-8000-000000000002'::uuid
           where id = '5eed0000-0000-4000-8003-000000000001'::uuid$sql$)$q$,
  'boards.owner_id cannot change',
  'guard: a client-set flag opens nothing — the allowance needs the handover''s own role');
select pg_temp.as('5eed0000-0000-4000-8000-000000000001'::uuid,
  $$select set_config('orbit.board_owner_handover', '', true)$$);
select throws_like(
  $q$update public.boards
      set owner_id = '5eed0000-0000-4000-8000-000000000002'::uuid
    where id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$,
  'boards.owner_id cannot change',
  'guard: the maintenance role needs the flag window too');
select throws_like(
  $q$update public.boards
      set owner_id = null
    where id = '5eed0000-0000-4000-8003-000000000001'::uuid$q$,
  'boards.owner_id cannot change',
  'guard: the unlink allowance is depth-gated, not role-gated — a privileged direct write of NULL is still refused');

-- ── the creator rights: a current member keeps them ──────────────────────

insert into public.boards (id, name, workspace_id, owner_id, description)
values ('5eed0000-0000-4000-8003-000000000008'::uuid, 'Foundling',
        '5eed0000-0000-4000-8001-00000000000a'::uuid,
        '5eed0000-0000-4000-8000-000000000004'::uuid,
        'A member''s board');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000004'::uuid,
         $$select public.user_board_access('5eed0000-0000-4000-8003-000000000008'::uuid)$$),
         'edit',
         'creator: a member who made the board keeps edit');
select pg_temp.as('5eed0000-0000-4000-8000-000000000004'::uuid,
  $$update public.boards set name = 'Renamed'
     where id = '5eed0000-0000-4000-8003-000000000008'::uuid$$);
select is((select name from public.boards
            where id = '5eed0000-0000-4000-8003-000000000008'::uuid), 'Renamed',
         'creator: the edit right writes through RLS');
insert into public.board_access (board_id, user_id, access)
values ('5eed0000-0000-4000-8003-000000000008'::uuid,
        '5eed0000-0000-4000-8000-000000000004'::uuid, 'view');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000004'::uuid,
         $$select public.user_board_access('5eed0000-0000-4000-8003-000000000008'::uuid)$$),
         'view',
         'creator: a personal override beats the creator pointer');
select pg_temp.as('5eed0000-0000-4000-8000-000000000004'::uuid,
  $$update public.boards set name = 'Renamed Again'
     where id = '5eed0000-0000-4000-8003-000000000008'::uuid$$);
select is((select name from public.boards
            where id = '5eed0000-0000-4000-8003-000000000008'::uuid), 'Renamed',
         'creator: the view override takes the edit right away');
select pg_temp.as('5eed0000-0000-4000-8000-000000000004'::uuid,
  $$delete from public.boards where id = '5eed0000-0000-4000-8003-000000000008'::uuid$$);
select is((select count(*)::int from public.boards
            where id = '5eed0000-0000-4000-8003-000000000008'::uuid), 0,
         'creator: the delete right survives the override');

-- ── leave: the boards follow the membership out ──────────────────────────

insert into public.boards (id, name, workspace_id, owner_id, description)
values ('5eed0000-0000-4000-8003-000000000007'::uuid, 'Memento',
        '5eed0000-0000-4000-8001-00000000000b'::uuid,
        '5eed0000-0000-4000-8000-000000000003'::uuid,
        'Mia''s ws B board');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_leave_workspace',
                jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000b'::uuid))
              ->> 'ok'), 'true',
         'leave: the member leaves through the op');
select is((select owner_id from public.boards
            where id = '5eed0000-0000-4000-8003-000000000007'::uuid),
          '5eed0000-0000-4000-8000-000000000006'::uuid,
         'leave: the boards the departing member created pass to the workspace owner');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000006'::uuid,
         $$select public.user_board_access_for('5eed0000-0000-4000-8003-000000000007'::uuid,
                                               '5eed0000-0000-4000-8000-000000000003'::uuid)$$),
         null,
         'leave: the departed member has no access to the board they created');
-- Re-joining starts fresh: nothing comes back.
insert into public.workspace_members (workspace_id, user_id, role)
values ('5eed0000-0000-4000-8001-00000000000b'::uuid,
        '5eed0000-0000-4000-8000-000000000003'::uuid, 'member');
select is((select owner_id from public.boards
            where id = '5eed0000-0000-4000-8003-000000000007'::uuid),
          '5eed0000-0000-4000-8000-000000000006'::uuid,
         'rejoin: nothing comes back — the board stays with the workspace owner');
select is(pg_temp.val('5eed0000-0000-4000-8000-000000000003'::uuid,
         $$select public.user_board_access('5eed0000-0000-4000-8003-000000000007'::uuid)$$),
         null,
         'rejoin: the returning member starts fresh');

-- ── removal and the owner handover: a temp workspace ─────────────────────

create temp table reliquish on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_create_workspace',
                      jsonb_build_object('name', 'Relinquish'))
          ) -> 'data' ->> 'workspace_id')::uuid as id;
insert into public.workspace_members (workspace_id, user_id, role)
values ((select id from reliquish), '5eed0000-0000-4000-8000-000000000003'::uuid, 'member');
insert into public.boards (id, name, workspace_id, owner_id, description)
values ('5eed0000-0000-4000-8003-000000000009'::uuid, 'Relic',
        (select id from reliquish),
        '5eed0000-0000-4000-8000-000000000003'::uuid,
        'Mia''s board in the temp workspace');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_remove_member',
                jsonb_build_object('workspace_id', (select id from reliquish),
                                   'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid))
              ->> 'ok'), 'true',
         'remove: the owner removes the member through the op');
select is((select owner_id from public.boards
            where id = '5eed0000-0000-4000-8003-000000000009'::uuid),
          '5eed0000-0000-4000-8000-000000000005'::uuid,
         'remove: the removed member''s boards pass to the workspace owner');
-- The owner handover: the leave op moves workspaces.owner_id first, and
-- the trigger reads the fresh pointer.
insert into public.workspace_members (workspace_id, user_id, role)
values ((select id from reliquish), '5eed0000-0000-4000-8000-000000000003'::uuid, 'member');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_update_member_role',
                jsonb_build_object('workspace_id', (select id from reliquish),
                                   'user_id', '5eed0000-0000-4000-8000-000000000003'::uuid,
                                   'role', 'owner'))
              -> 'data' ->> 'role'), 'owner',
         'fixture: the co-owner promotion lands through the op');
insert into public.boards (id, name, workspace_id, owner_id, description)
values ('5eed0000-0000-4000-8003-00000000000a'::uuid, 'Anchorage',
        (select id from reliquish),
        '5eed0000-0000-4000-8000-000000000005'::uuid,
        'The departing owner''s board');
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_leave_workspace',
                jsonb_build_object('workspace_id', (select id from reliquish)))
              ->> 'ok'), 'true',
         'leave: the owner leaves through the op');
select is((select owner_id from public.workspaces where id = (select id from reliquish)),
          '5eed0000-0000-4000-8000-000000000003'::uuid,
         'leave: workspaces.owner_id moved to the remaining owner');
select is((select owner_id from public.boards
            where id = '5eed0000-0000-4000-8003-00000000000a'::uuid),
          '5eed0000-0000-4000-8000-000000000003'::uuid,
         'leave: the leaving owner''s boards follow the pointer to the new owner');

-- ── the fallback: another owner-tier member takes the boards ──────────────

create temp table adopt on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000004'::uuid, 'mcp_create_workspace',
                      jsonb_build_object('name', 'Adopt'))
          ) -> 'data' ->> 'workspace_id')::uuid as id;
insert into public.workspace_members (workspace_id, user_id, role)
values ((select id from adopt), '5eed0000-0000-4000-8000-000000000003'::uuid, 'owner');
insert into public.boards (id, name, workspace_id, owner_id, description)
values ('5eed0000-0000-4000-8003-00000000000c'::uuid, 'Gift',
        (select id from adopt),
        '5eed0000-0000-4000-8000-000000000004'::uuid,
        'The departing pointer-holder''s board');
-- The only writer that can leave workspaces.owner_id on the departed
-- member is maintenance itself (the ops move the pointer first); the
-- session's role stands in for it.
delete from public.workspace_members
 where workspace_id = (select id from adopt)
   and user_id = '5eed0000-0000-4000-8000-000000000004'::uuid;
select is((select owner_id from public.boards
            where id = '5eed0000-0000-4000-8003-00000000000c'::uuid),
          '5eed0000-0000-4000-8000-000000000003'::uuid,
         'fallback: with the pointer still on the departed member, another owner-tier member takes the boards');
select is((select owner_id from public.workspaces where id = (select id from adopt)),
          '5eed0000-0000-4000-8000-000000000004'::uuid,
         'fallback: the handover never touches workspaces.owner_id (moving it is the ops'' job)');

-- ── workspace deletion: the cascade holds no error ───────────────────────

create temp table wrecks on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_create_workspace',
                      jsonb_build_object('name', 'Wrecks'))
          ) -> 'data' ->> 'workspace_id')::uuid as id;
create temp table wrecked on commit drop as
  select ((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_create_board',
                      jsonb_build_object('name', 'Wrecked',
                                         'workspace_id', (select id from wrecks)))
          ) -> 'data' ->> 'board_id')::uuid as id;
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000005'::uuid, 'mcp_delete_workspace',
                jsonb_build_object('workspace_id', (select id from wrecks)))
              ->> 'ok'), 'true',
         'delete: the workspace deletes through the op (the membership cascade runs the departed-member cleanup without an error)');
select is((select count(*)::int from public.boards where id = (select id from wrecked)), 0,
         'delete: the workspace''s boards went with it (the workspace owns them)');
select is((select count(*)::int from public.workspace_members
            where workspace_id = (select id from wrecks)), 0,
         'delete: the memberships went with it');

-- ── account deletion keeps the boards ────────────────────────────────────
-- The departing account is Vic: a plain member of ws A (no owner-tier
-- seat anywhere — 0105's guard lets his cascade through), holding a
-- board, an override, a team seat and a saved chat pref.
insert into public.boards (id, name, workspace_id, owner_id, description)
values ('5eed0000-0000-4000-8003-000000000006'::uuid, 'Keepsake',
        '5eed0000-0000-4000-8001-00000000000a'::uuid,
        '5eed0000-0000-4000-8000-000000000004'::uuid,
        'Vic''s board in ws A');
insert into public.team_members (team_id, user_id, role)
values ('5eed0000-0000-4000-8002-000000000001'::uuid,
        '5eed0000-0000-4000-8000-000000000004'::uuid, 'member');
select lives_ok(
  $$delete from public.profiles where id = '5eed0000-0000-4000-8000-000000000004'::uuid$$,
  'delete: the profile delete completes (the membership cascade hands the boards over in the same statement)');
select is((select count(*)::int from public.profiles
            where id = '5eed0000-0000-4000-8000-000000000004'::uuid), 0,
         'delete: the profile row is gone');
select is((select count(*)::int from public.boards
            where id = '5eed0000-0000-4000-8003-000000000006'::uuid), 1,
         'delete: account deletion keeps the boards (no CASCADE off profiles)');
select is((select owner_id from public.boards
            where id = '5eed0000-0000-4000-8003-000000000006'::uuid),
          '5eed0000-0000-4000-8000-000000000001'::uuid,
         'delete: the departed member''s boards passed to the workspace owner');
select is((select count(*)::int from public.board_access
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 0,
         'delete: his overrides went with the profile');
select is((select count(*)::int from public.team_members
            where user_id = '5eed0000-0000-4000-8000-000000000004'::uuid), 0,
         'delete: his team seats went with the profile');
select is((select count(*)::int from public.boards where owner_id is null), 0,
         'delete: no board is left without a creator pointer');

select * from finish();
rollback;
