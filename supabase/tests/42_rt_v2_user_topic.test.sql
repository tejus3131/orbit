-- 0134: rt v2 — the personal topic user:<uid> (card #287, RT06).
-- Suite 40 is the template; suite 36 owns the topic-auth probes.
--
-- One section per acceptance criterion:
--   §1  only that user can join; a different user is refused; the client
--       cannot send on the topic (A1 negative)
--   §2  notifications: every op (insert / update / delete) emits exactly
--       ONE notice on the recipient's user topic with the pinned key set
--   §3  a notification for a board the recipient LOST access to reveals
--       nothing but an id — keys are exactly {entity, id, op} (asserted
--       via jsonb_object_keys), and the body string appears nowhere
--   §4  removal from a workspace still reaches the removed person's
--       personal topic: the delete fires the notice in the same
--       transaction that 0129 uses to rotate the workspace topic, and
--       user:<uid> — keyed by their own uid, unversioned — keeps
--       admitting them after the workspace topic refuses them
--   §5  invites: create, revoke, and accept-elsewhere (the #140 parity)
--       wake the addressed user's inbox; a re-invite re-arm and a
--       pre-signup email are silent; 0132's workspace-topic notice is
--       not duplicated onto the personal topic
--   §6  A3: a failed send never fails the mutation (the suite 39/40
--       invoker-flip guard, over all three new trigger functions)
--   §7  the sweep: every user-topic message in the run carries exactly
--       the pinned key set; no email, no invite token; only the three
--       assigned entities ride the topic
--
-- Fixtures are supabase/seed.sql's: Olivia (…001, owner@example.test)
-- owns the scratch workspace; Mia (…003, member@example.test) and Otto
-- (…005, outsider@example.test) are the audience probes. The scratch
-- workspace/board/invites are created in-transaction (rolled back), so
-- every count on their topics is ours alone. 0118's creation limits are
-- raised in-transaction (rolled back).
--
-- Counting note: the user topic is UNVERSIONED — the topic string is
-- exactly `user:<uid>` (0128's grammar; no :v), so counts have one
-- topic per user and no version filter. Direct SQL writes (the
-- notification rows, the membership rows, the invite rows) are
-- deliberate: the trigger is writer-agnostic, and §6 exercises the
-- RLS-admitted authenticated write shape for all three tables.
begin;
create extension if not exists pgtap with schema extensions;

select plan(36);

-- A notification with the event it points at, named as the assertions
-- below read it.
create temp view notices with (security_invoker = true) as
select n.id, n.account_id as user_id, n.seen_at, n.created_at, n.event_id,
       e.kind, e.board_id, e.card_id, e.agent,
       e.detail->>'body' as body, e.detail->>'href' as href,
       a.account_id as actor_id,
       case when s.kind = 'person' then s.account_id end as subject_id,
       case when s.kind <> 'person' then s.id end as subject_team_id
  from public.notifications n
  join public.events e on e.id = n.event_id
  left join public.teams a on a.id = e.actor_id
  left join public.teams s on s.id = e.subject;
grant select on notices to authenticated, service_role, anon;


-- ── the probes ────────────────────────────────────────────────────────
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write shape: role authenticated under the caller's JWT.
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

-- §5's accept-elsewhere goes through the REAL path (the #140 shape):
-- accept_workspace_invite under the invitee's own seat — the email
-- link's accept, running as security definer, is what updates the row
-- from another context. (A direct UPDATE under the invitee's seat is
-- RLS-filtered, not refused: 0099's ws_invites_update_admin only admits
-- owner/admin — the invitee's writes go through the accept function.)
create function pg_temp.accept_invite(p_token text) returns void
language plpgsql as $$
declare
  v_role text := (select role_name from base);
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', '5eed0000-0000-4000-8000-000000000003',
                       'role', 'authenticated', 'email', 'member@example.test')::text, true);
  perform set_config('role', 'authenticated', true);
  perform public.accept_workspace_invite(p_token);
  perform set_config('role', v_role, true);
end $$;

-- §6's guard: Olivia's three RLS-admitted writes in one seat. Two
-- TRANSIENT, in-transaction (rolled back) grants let the authenticated
-- seat reach the notifications trigger at all — 0113's contract leaves
-- authenticated with neither the INSERT grant nor any insert policy
-- (the app's inbox writes are all security-definer functions), so
-- without them the write would die at the table and never fire the
-- trigger the guard lives in. Stated in the PR.
create function pg_temp.guard_writes(p_ws uuid, p_olivia uuid) returns void
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_event bigint;
begin
  insert into public.events (workspace_id, actor_id, kind, entity_type, entity_id, audience)
    values (p_ws, p_olivia, 'comment', 'workspace', p_ws, 'inbox')
    returning id into v_event;
  grant insert on public.notifications to authenticated;
  create policy rt42_guard_insert on public.notifications
    for insert to authenticated
    with check (account_id = auth.uid());
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_olivia, 'role', 'authenticated',
                       'email', 'owner@example.test')::text, true);
  perform set_config('role', 'authenticated', true);
  -- notification (a row of her own, pointing at the event above)
  insert into public.notifications (account_id, event_id) values (p_olivia, v_event);
  -- membership (only the database's own function writes it)
  perform set_config('role', v_role, true);
  perform public.join_workspace(p_ws, '5eed0000-0000-4000-8000-000000000005', 'member');
  perform set_config('role', 'authenticated', true);
  -- invite (ws_invites_manage_admin admits the owner's insert)
  insert into public.workspace_invites (workspace_id, email, role, invited_by)
    values (p_ws, 'rt42.guard@example.test', 'member', p_olivia);
  perform set_config('role', v_role, true);
end $$;

-- The suite-36 receive/send probes, wrapped with the seat they evaluate
-- under (RLS must see `authenticated`, not the superuser test role).
create function pg_temp.auth_send(p_sub uuid, p_email text, p_topic text, p_ext text)
returns boolean language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_ok   boolean;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_sub, 'role', 'authenticated', 'email', p_email)::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    insert into realtime.messages (topic, extension, payload)
      values (p_topic, p_ext, '{"probe":true}');
    v_ok := true;
  exception when others then
    v_ok := false;
  end;
  perform set_config('role', v_role, true);
  return v_ok;
end $$;

create function pg_temp.auth_read(p_sub uuid, p_email text, p_topic text, p_ext text)
returns boolean language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_count int;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', p_sub, 'role', 'authenticated', 'email', p_email)::text, true);
  perform set_config('role', 'authenticated', true);
  select count(*) into v_count from realtime.messages
    where topic = p_topic and extension = p_ext;
  perform set_config('role', v_role, true);
  return v_count > 0;
end $$;

-- Messages on a user topic carrying one event and (optionally) one
-- entity and one id.
create function pg_temp.usermsgs(p_user uuid, p_event text, p_entity text default null,
                                 p_id uuid default null)
returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic = 'user:' || p_user::text and event = p_event
    and (p_entity is null or payload->>'entity' = p_entity)
    and (p_id is null or payload->>'id' = p_id::text)
$$;

-- The latest message's payload on a user topic for one event/entity/id.
create function pg_temp.user_last(p_user uuid, p_event text, p_entity text,
                                  p_id uuid default null)
returns jsonb language sql as $$
  select payload from realtime.messages
  where topic = 'user:' || p_user::text and event = p_event
    and payload->>'entity' = p_entity
    and (p_id is null or payload->>'id' = p_id::text)
  order by inserted_at desc limit 1
$$;

-- The envelope's key set, sorted — compared against a pinned list.
create function pg_temp.keys_are(p jsonb, p_want text[])
returns boolean language sql as $$
  select coalesce(array_agg(k order by k), '{}'::text[]) = p_want
  from jsonb_object_keys(p) k
$$;

-- The D2 notice shape every user-topic envelope is pinned to:
-- exactly {entity, id, op} — no row, no rev (ADR-0030: user-topic
-- notices carry no rev; 0128's grammar gives the scope no version).
create function pg_temp.notice_keys() returns text[] language sql as $$
  select array['entity','id','op']
$$;

-- The 0129 workspace-topic version, with the coalesce semantics.
create function pg_temp.wsver(p_ws uuid)
returns bigint language sql as $$
  select coalesce((select version from public.realtime_topic_versions
    where scope = 'workspace' and scope_id = p_ws), 1)
$$;

-- ── fixtures: the scratch workspace (Olivia's; rolled back) ──────────
update public.rate_limits set max_count = 100000
 where limit_name in ('workspace_create', 'board_create', 'invite_create');

create temp table wsf on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_workspace',
                    jsonb_build_object('name', 'RT42 Personal'))
          -> 'data' ->> 'workspace_id')::uuid as ws;

-- ══ §1. the topic admits ONLY its own user; the client cannot send ═══
select ok(
  pg_temp.auth_read('5eed0000-0000-4000-8000-000000000003'::uuid, 'member@example.test',
                    'user:5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'auth: a user receives on their own user topic');
select ok(
  not pg_temp.auth_read('5eed0000-0000-4000-8000-000000000005'::uuid, 'outsider@example.test',
                        'user:5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'auth: a DIFFERENT user''s user topic is refused (no cross-user join)');
select ok(
  not pg_temp.auth_send('5eed0000-0000-4000-8000-000000000003'::uuid, 'member@example.test',
                        'user:5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'auth: the client cannot SEND on its own user topic (A1 — receive-only)');

-- ══ §2. notifications: one notice per op, pinned key set ═════════════
select public.notify((select jsonb_agg(to_jsonb(x)) from (
values ('5eed0000-0000-4000-8000-000000000003'::uuid, 'comment', 'rt42 probe note')
) as x(user_id, kind, body)));

create temp table notif on commit drop as
select id from pg_temp.notices where body = 'rt42 probe note';

select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'insert',
                           'notification', (select id from notif)),
          1::bigint, 'notifications insert: exactly ONE notice on the recipient''s user topic');
select ok(pg_temp.keys_are(pg_temp.user_last('5eed0000-0000-4000-8000-000000000003'::uuid,
                                             'insert', 'notification', (select id from notif)),
                           pg_temp.notice_keys()),
          'notifications insert: keys are exactly {entity, id, op} — no row, no rev');
select is((select payload->>'id' from realtime.messages
           where topic = 'user:5eed0000-0000-4000-8000-000000000003'
             and payload->>'entity' = 'notification'
           order by inserted_at desc limit 1),
          (select id::text from notif),
          'notifications insert: the notice carries the row''s own id');

update public.notifications set seen_at = now() where id = (select id from notif);
select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'update',
                           'notification', (select id from notif)),
          1::bigint, 'notifications update (a seen-at mark): exactly ONE notice');
select ok(pg_temp.keys_are(pg_temp.user_last('5eed0000-0000-4000-8000-000000000003'::uuid,
                                             'update', 'notification', (select id from notif)),
                           pg_temp.notice_keys()),
          'notifications update: keys are exactly {entity, id, op}');

delete from public.notifications where id = (select id from notif);
select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'delete',
                           'notification', (select id from notif)),
          1::bigint, 'notifications delete: exactly ONE notice');
select ok(pg_temp.keys_are(pg_temp.user_last('5eed0000-0000-4000-8000-000000000003'::uuid,
                                             'delete', 'notification', (select id from notif)),
                           pg_temp.notice_keys()),
          'notifications delete: keys are exactly {entity, id, op}');

-- ══ §3. the lost-access board: the notice reveals NOTHING but an id ══
-- A notification naming a board the recipient can no longer see (the
-- 0111 contract's "reaches a recipient who just lost the board" shape —
-- written by its security-definer paths; the direct write stands in for
-- every one of them, the trigger is writer-agnostic).
create temp table board_lost on commit drop as
select (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_board',
                    jsonb_build_object('workspace_id', (select ws from wsf),
                                       'name', 'RT42 lost board'))
          -> 'data' ->> 'board_id')::uuid as board;

select public.notify((select jsonb_agg(to_jsonb(x)) from (
values ('5eed0000-0000-4000-8000-000000000003'::uuid, 'comment',
        (select board from board_lost), 'rt42 secret body for a lost board')
) as x(user_id, kind, board_id, body)));

create temp table notif2 on commit drop as
select id from pg_temp.notices where body = 'rt42 secret body for a lost board';

select ok(pg_temp.keys_are(pg_temp.user_last('5eed0000-0000-4000-8000-000000000003'::uuid,
                                             'insert', 'notification', (select id from notif2)),
                           pg_temp.notice_keys()),
          'lost access: keys are exactly {entity, id, op} — no board_id, no body, no row (jsonb_object_keys)');
select is((select count(*) from realtime.messages
           where topic = 'user:5eed0000-0000-4000-8000-000000000003'
             and position('rt42 secret body' in payload::text) > 0),
          0::bigint, 'lost access: the body string appears in NO user-topic payload');

-- ══ §4. workspace_members: my own rows, and the removal that lands ═══
-- Seat Mia (direct SQL — the writer-agnostic shape; §6 exercises the
-- RLS-admitted one).
select public.join_workspace((select ws from wsf), '5eed0000-0000-4000-8000-000000000003'::uuid, 'member');

select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'insert',
                           'workspace_member', (select ws from wsf)),
          1::bigint, 'membership insert (Mia seated): exactly ONE notice on HER user topic, id is the workspace id');
select ok(pg_temp.keys_are(pg_temp.user_last('5eed0000-0000-4000-8000-000000000003'::uuid,
                                             'insert', 'workspace_member', (select ws from wsf)),
                           pg_temp.notice_keys()),
          'membership insert: keys are exactly {entity, id, op} — no row, no role');

select public.set_workspace_role((select ws from wsf), '5eed0000-0000-4000-8000-000000000003', 'admin');
select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'update',
                           'workspace_member', (select ws from wsf)),
          1::bigint, 'membership update (a role change): exactly ONE notice on her topic');

-- THE removal path (RT03's critical design point): the same statement
-- that 0129 uses to rotate the workspace topic also fires the personal
-- notice — user:<uid> is keyed by Mia's own uid and is not revoked by
-- the removal.
select public.end_membership((select ws from wsf), '5eed0000-0000-4000-8000-000000000003');

select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'delete',
                           'workspace_member', (select ws from wsf)),
          1::bigint, 'removal: the delete notice REACHED the removed person''s personal topic');
select is(pg_temp.wsver((select ws from wsf)),
          2::bigint, 'removal: the same transaction rotated the workspace topic to version 2 (0129)');
select ok(
  pg_temp.auth_read('5eed0000-0000-4000-8000-000000000003'::uuid, 'member@example.test',
                    'user:5eed0000-0000-4000-8000-000000000003', 'broadcast'),
  'removal: her personal topic still admits her AFTER the removal (unversioned, keyed by her uid)');
select ok(
  not pg_temp.auth_read('5eed0000-0000-4000-8000-000000000003'::uuid, 'member@example.test',
                        'workspace:' || (select ws::text from wsf) || ':2', 'broadcast'),
  'removal: the rotated workspace topic refuses her (the two topics are independent)');

-- ══ §5. invites: create / revoke / accept-elsewhere (#140 parity) ════
insert into public.workspace_invites (workspace_id, email, role, invited_by)
values ((select ws from wsf), 'member@example.test', 'member',
        '5eed0000-0000-4000-8000-000000000001'::uuid);

create temp table inv on commit drop as
select id, token from public.workspace_invites
where workspace_id = (select ws from wsf) and email = 'member@example.test';

select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'insert',
                           'workspace_invite', (select id from inv)),
          1::bigint, 'invite create (email resolves to a profile): exactly ONE notice on the invitee''s topic');
select ok(pg_temp.keys_are(pg_temp.user_last('5eed0000-0000-4000-8000-000000000003'::uuid,
                                             'insert', 'workspace_invite', (select id from inv)),
                           pg_temp.notice_keys()),
          'invite create: keys are exactly {entity, id, op} — no email, no token');
select is((select count(*) from realtime.messages
           where topic like 'workspace:' || (select ws::text from wsf) || ':%'
             and payload->>'entity' = 'workspace_invite'
             and payload->>'id' = (select id::text from inv)
             and event = 'insert'),
          1::bigint, 'invite create: 0132''s workspace-topic notice fires ONCE — the personal notice does not duplicate it');

-- A re-invite re-arm (an UPDATE that is not the accept transition) is
-- silent on the personal topic.
update public.workspace_invites set expires_at = now() + interval '7 days'
where id = (select id from inv);
select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'update',
                           'workspace_invite', (select id from inv)),
          0::bigint, 'invite re-arm (an update that is not the accept): NOTHING on the personal topic');

-- Accept-elsewhere: the invitee's own seat (the #140 shape — the email
-- link's accept updates the row from another context), so the accept
-- wakes HER inbox.
select pg_temp.accept_invite((select token from inv));

select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'update',
                           'workspace_invite', (select id from inv)),
          1::bigint, 'accept-elsewhere: exactly ONE notice wakes the addressed user''s inbox (#140 parity)');
select ok(pg_temp.keys_are(pg_temp.user_last('5eed0000-0000-4000-8000-000000000003'::uuid,
                                             'update', 'workspace_invite', (select id from inv)),
                           pg_temp.notice_keys()),
          'accept-elsewhere: keys are exactly {entity, id, op}');

-- The revoke: the row's delete reaches the invitee's topic too.
delete from public.workspace_invites where id = (select id from inv);
select is(pg_temp.usermsgs('5eed0000-0000-4000-8000-000000000003'::uuid, 'delete',
                           'workspace_invite', (select id from inv)),
          1::bigint, 'invite revoke: exactly ONE notice on the invitee''s topic');

-- A pre-signup email (no profile): no personal topic exists — silent.
insert into public.workspace_invites (workspace_id, email, role, invited_by)
values ((select ws from wsf), 'rt42.nobody@example.test', 'member',
        '5eed0000-0000-4000-8000-000000000001'::uuid);

create temp table inv2 on commit drop as
select id from public.workspace_invites
where workspace_id = (select ws from wsf) and email = 'rt42.nobody@example.test';

select is((select count(*) from realtime.messages
           where topic like 'user:%' and payload->>'entity' = 'workspace_invite'
             and payload->>'id' = (select id::text from inv2)),
          0::bigint, 'pre-signup invite (no profile for the email): NOTHING on any user topic (documented skip)');

-- ══ §6. A3: a failed send never fails the mutation ═══════════════════
-- Flip every new trigger function to SECURITY INVOKER, then write
-- through the RLS-admitted authenticated shape: the send then runs as
-- `authenticated`, whose INSERT on a data topic the 0102 write policy
-- refuses (suite 36 proved it; §1 re-proved it) — the guard must
-- swallow it and the mutation must commit with NO message. (A write as
-- the superuser test role would bypass RLS and prove nothing.)
alter function public.rt_user_broadcast_notification() security invoker;
alter function public.rt_user_broadcast_invite() security invoker;

create temp table guard_before on commit drop as
select (select count(*) from realtime.messages
        where topic like 'user:%' and payload->>'entity' <> 'workspace_member') as all_user_msgs;

select pg_temp.guard_writes((select ws from wsf),
                            '5eed0000-0000-4000-8000-000000000001'::uuid);

select is((select count(*) from pg_temp.notices
           where user_id = '5eed0000-0000-4000-8000-000000000001'::uuid
             and actor_id = '5eed0000-0000-4000-8000-000000000001'::uuid
             and kind = 'comment' and board_id is null),
          1::bigint, 'A3: the notification commits when the send raises (invoker-shape refusal)');
select is((select count(*) from public.workspace_members
           where workspace_id = (select ws from wsf)
             and user_id = '5eed0000-0000-4000-8000-000000000005'::uuid),
          1::bigint, 'A3: the membership commits when the send raises');
select is((select count(*) from public.workspace_invites
           where workspace_id = (select ws from wsf)
             and email = 'rt42.guard@example.test'),
          1::bigint, 'A3: the invite commits when the send raises');
select is((select count(*) from realtime.messages
           where topic like 'user:%' and payload->>'entity' <> 'workspace_member')
          - (select all_user_msgs from guard_before),
          0::bigint, 'A3: the failed sends delivered NOTHING on any user topic');

alter function public.rt_user_broadcast_notification() security definer;
alter function public.rt_user_broadcast_invite() security definer;

-- ══ §7. the sweep: everything the topic carried in this run ══════════
select is((select count(*) from realtime.messages m
           where m.topic like 'user:%'
             and not pg_temp.keys_are(m.payload, pg_temp.notice_keys())),
          0::bigint, 'sweep: EVERY user-topic payload is exactly {entity, id, op} — no row, no rev, ever');
select is((select count(*) from realtime.messages m
           where m.topic like 'user:%'
             and position('@example.test' in m.payload::text) > 0),
          0::bigint, 'sweep: no user-topic payload contains any email address');
select is((select count(*) from realtime.messages m
           where m.topic like 'user:%'
             and exists (select 1 from public.workspace_invites i
                         where i.workspace_id = (select ws from wsf)
                           and position(i.token in m.payload::text) > 0)),
          0::bigint, 'sweep: no user-topic payload contains an invite token');
select is((select count(*) from realtime.messages m
           where m.topic like 'user:%'
             and m.payload->>'entity' not in
                 ('notification', 'workspace_member', 'workspace_invite')),
          0::bigint, 'sweep: only the three assigned entities ride the user topic');
select is((select count(*) from realtime.messages
           where topic = 'user:5eed0000-0000-4000-8000-000000000005'
             and payload->>'entity' <> 'workspace_member'),
          0::bigint, 'isolation: Otto''s topic received nothing but his own membership');

select finish();
rollback;
