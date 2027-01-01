-- Deterministic local + CI fixtures (card #157). `supabase db reset`
-- applies this after the migrations ([db.seed] in config.toml). It is
-- NEVER applied to a hosted project: the deploy workflows run
-- `supabase db push` without --include-seed, which pushes migrations only.
--
-- Every id starts with 5eed0000 and every email ends in @example.test so
-- the fixtures can't collide with the server tests' self-seeded rows
-- (random UUIDs, @orbit.local / *.test emails). The fourth UUID group
-- names the entity type:
--   8000 users · 8001 workspaces · 8002 teams · 8003 boards · 8004 lists
--   8005 cards · 8006 tags · 8007 api tokens · 8008 board messages
--   8009 card comments · 800a notifications
--
-- Rows go in through the same machinery the app uses: auth.users fires
-- handle_new_user (profiles), cards get their number from the trigger,
-- positions come from allocate_card_position / allocate_list_position,
-- message seqs from next_message_seq, and the board_revisions / counter
-- triggers fire on every insert. The pgTAP suites in supabase/tests/
-- depend on the shape described here; change both together.

-- ── users ───────────────────────────────────────────────────────────────
-- Sign in locally with the magic link (email → Mailpit at :54324). No
-- passwords are set: there is nothing to leak.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change, email_change_token_new
)
select u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       u.email, '', now(), now(), now(),
       '{"provider":"email","providers":["email"]}', jsonb_build_object('name', u.name),
       -- GoTrue scans these as strings: NULL breaks its user lookups.
       '', '', '', ''
from (values
  ('5eed0000-0000-4000-8000-000000000001'::uuid, 'owner@example.test',    'Olivia Owner'),
  ('5eed0000-0000-4000-8000-000000000002'::uuid, 'admin@example.test',    'Adam Admin'),
  ('5eed0000-0000-4000-8000-000000000003'::uuid, 'member@example.test',   'Mia Member'),
  ('5eed0000-0000-4000-8000-000000000004'::uuid, 'viewer@example.test',   'Vic Viewer'),
  ('5eed0000-0000-4000-8000-000000000005'::uuid, 'outsider@example.test', 'Otto Outsider'),
  ('5eed0000-0000-4000-8000-000000000006'::uuid, 'beta@example.test',     'Bea Beta')
) as u(id, email, name);

insert into auth.identities (id, provider_id, user_id, identity_data, provider, created_at, updated_at)
select u.id, u.id::text, u.id,
       jsonb_build_object('sub', u.id, 'email', u.email, 'email_verified', true, 'phone_verified', false),
       'email', now(), now()
from auth.users u
where u.id::text like '5eed0000-%';

-- They have been through the welcome page (0175), and are not recorded.
insert into public.account_consents (account_id, terms_version, terms_accepted_at, tracking, tracking_answered_at, tracking_refusals)
select a.id, '2027-01-02', now(), false, now(), 1
from public.accounts a
where a.id::text like '5eed0000-%';

-- ── workspaces ──────────────────────────────────────────────────────────
-- A: the main fixture (every role). B: the isolation fixture — Mia is a
-- member of both, so only the MCP scope stands between an A-scoped
-- connection and B's rows.
insert into public.workspaces (id, name, slug) values
  ('5eed0000-0000-4000-8001-00000000000a', 'Seed Alpha', 'seed-alpha'),
  ('5eed0000-0000-4000-8001-00000000000b', 'Seed Beta',  'seed-beta');

select public.join_workspace(v.w::uuid, v.u::uuid, v.r) from (values
  ('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000001', 'owner'),
  ('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000002', 'admin'),
  ('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003', 'member'),
  ('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000004', 'member'),
  ('5eed0000-0000-4000-8001-00000000000b', '5eed0000-0000-4000-8000-000000000006', 'owner'),
  ('5eed0000-0000-4000-8001-00000000000b', '5eed0000-0000-4000-8000-000000000003', 'member')
) as v(w, u, r);

-- ── team (A) ────────────────────────────────────────────────────────────
insert into public.teams (id, workspace_id, name, description) values
  ('5eed0000-0000-4000-8002-000000000001', '5eed0000-0000-4000-8001-00000000000a', 'Platform', 'Seeded team');
insert into public.team_members (team_id, user_id, role) values
  ('5eed0000-0000-4000-8002-000000000001', '5eed0000-0000-4000-8000-000000000003', 'admin'),
  ('5eed0000-0000-4000-8002-000000000001', '5eed0000-0000-4000-8000-000000000002', 'member');

-- ── boards ──────────────────────────────────────────────────────────────
-- Access setups in A (owner/admin get edit everywhere by role):
--   Roadmap        every member granted explicitly (Mia edit, Vic view); 200 cards
--   Platform       team-granted (Platform team, edit) — Vic has no access
--   Private        explicit board_access only (Mia edit)
--   Announcements  view-only (Mia view, Vic view)
insert into public.boards (id, workspace_id, name, created_by, description) values
  ('5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8001-00000000000a', 'Roadmap',       '5eed0000-0000-4000-8000-000000000001', 'Workspace-wide board (perf fixture)'),
  ('5eed0000-0000-4000-8003-000000000002', '5eed0000-0000-4000-8001-00000000000a', 'Platform',      '5eed0000-0000-4000-8000-000000000002', 'Team-granted board'),
  ('5eed0000-0000-4000-8003-000000000003', '5eed0000-0000-4000-8001-00000000000a', 'Private',       '5eed0000-0000-4000-8000-000000000001', 'Explicit board_access only'),
  ('5eed0000-0000-4000-8003-000000000004', '5eed0000-0000-4000-8001-00000000000a', 'Announcements', '5eed0000-0000-4000-8000-000000000001', 'View-only for members'),
  ('5eed0000-0000-4000-8003-00000000000b', '5eed0000-0000-4000-8001-00000000000b', 'Beta board',    '5eed0000-0000-4000-8000-000000000006', 'Workspace B board');

insert into public.board_access (board_id, team_id, access)
select b.id, public.person_of(b.workspace_id, v.u::uuid), v.a
from (values
  ('5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8000-000000000003', 'edit'),
  ('5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8000-000000000004', 'view'),
  ('5eed0000-0000-4000-8003-000000000003', '5eed0000-0000-4000-8000-000000000003', 'edit'),
  ('5eed0000-0000-4000-8003-000000000004', '5eed0000-0000-4000-8000-000000000003', 'view'),
  ('5eed0000-0000-4000-8003-000000000004', '5eed0000-0000-4000-8000-000000000004', 'view'),
  ('5eed0000-0000-4000-8003-00000000000b', '5eed0000-0000-4000-8000-000000000003', 'edit')
) as v(board_id, u, a)
join public.boards b on b.id = v.board_id::uuid;

insert into public.board_access (board_id, team_id, access) values
  ('5eed0000-0000-4000-8003-000000000002', '5eed0000-0000-4000-8002-000000000001', 'edit');

-- ── lists, cards, events ────────────────────────────────────────────────
-- List ids: 8004-0000000000BL (B = board digit, L = list 1..4).
-- Card ids: 8005-00000000BNNN (B = board digit, NNN = 001..200).
do $$
declare
  v_actor uuid;
  v_board uuid;
  v_list  uuid;
  v_card  uuid;
  v_lists text[] := array['Backlog', 'To do', 'In progress', 'Done'];
  v_cards int;
  b record;
  i int;
  l int;
begin
  for b in
    select * from (values
      ('1', '5eed0000-0000-4000-8000-000000000001'::uuid, 200),
      ('2', '5eed0000-0000-4000-8000-000000000002'::uuid, 6),
      ('3', '5eed0000-0000-4000-8000-000000000001'::uuid, 4),
      ('4', '5eed0000-0000-4000-8000-000000000001'::uuid, 3),
      ('b', '5eed0000-0000-4000-8000-000000000006'::uuid, 5)
    ) as t(d, owner, n)
  loop
    v_board := ('5eed0000-0000-4000-8003-00000000000' || b.d)::uuid;
    v_actor := b.owner;
    v_cards := b.n;
    perform public.log_event(v_actor, 'board.created', 'board', v_board, v_board, null,
                             jsonb_build_object('name', (select name from public.boards where id = v_board)));
    for l in 1..4 loop
      v_list := ('5eed0000-0000-4000-8004-0000000000' || b.d || l)::uuid;
      insert into public.lists (id, board_id, name, position)
      values (v_list, v_board, v_lists[l], public.allocate_list_position(v_board));
    end loop;
    for i in 1..v_cards loop
      -- Spread cards over the lists (Backlog-heavy, like a real board).
      l := case when i % 10 < 4 then 1 when i % 10 < 7 then 2 when i % 10 < 9 then 3 else 4 end;
      v_list := ('5eed0000-0000-4000-8004-0000000000' || b.d || l)::uuid;
      v_card := ('5eed0000-0000-4000-8005-00000000' || b.d || lpad(i::text, 3, '0'))::uuid;
      insert into public.cards (id, board_id, list_id, title, description, position, priority, created_by,
                                resolved_at, resolved_by)
      values (v_card, v_board, v_list,
              format('Seed card %s', i),
              case when i % 5 = 0 then format('Fixture description for card %s.', i) else '' end,
              public.allocate_card_position(v_list),
              (array[null, 'low', 'medium', 'high', 'urgent'])[1 + i % 5],
              v_actor,
              case when l = 4 then now() end,
              case when l = 4 then v_actor end);
      perform public.log_event(v_actor, 'created', 'card', v_card, v_board, v_card,
                               jsonb_build_object('title', format('Seed card %s', i), 'list', v_lists[l]));
    end loop;
  end loop;
end $$;

-- ── tags ────────────────────────────────────────────────────────────────
-- Same tag name in both workspaces on purpose (tags are per-workspace).
insert into public.tags (id, workspace_id, name, description) values
  ('5eed0000-0000-4000-8006-0000000000a1', '5eed0000-0000-4000-8001-00000000000a', 'bug',     'Something is broken'),
  ('5eed0000-0000-4000-8006-0000000000a2', '5eed0000-0000-4000-8001-00000000000a', 'feature', 'New capability'),
  ('5eed0000-0000-4000-8006-0000000000a3', '5eed0000-0000-4000-8001-00000000000a', 'perf',    'Performance work'),
  ('5eed0000-0000-4000-8006-0000000000b1', '5eed0000-0000-4000-8001-00000000000b', 'bug',     'Workspace B bug tag');

insert into public.card_tags (card_id, tag_id)
select c.id, ('5eed0000-0000-4000-8006-0000000000a' || (1 + c.number % 3))::uuid
from public.cards c
where c.board_id = '5eed0000-0000-4000-8003-000000000001' and c.number % 4 = 0;

insert into public.card_tags (card_id, tag_id) values
  ('5eed0000-0000-4000-8005-00000000b001', '5eed0000-0000-4000-8006-0000000000b1');

-- ── assignees ───────────────────────────────────────────────────────────
-- Assignees are teams; these are the people's own.
insert into public.card_assignees (card_id, team_id)
select c.id, public.person_of('5eed0000-0000-4000-8001-00000000000a',
         case when c.number % 2 = 0 then '5eed0000-0000-4000-8000-000000000003'::uuid
              else '5eed0000-0000-4000-8000-000000000002'::uuid end)
from public.cards c
where c.board_id = '5eed0000-0000-4000-8003-000000000001' and c.number % 7 = 0;

insert into public.card_assignees (card_id, team_id) values
  ('5eed0000-0000-4000-8005-00000000b001',
   public.person_of('5eed0000-0000-4000-8001-00000000000b', '5eed0000-0000-4000-8000-000000000003'));

-- ── board chat + card comments ──────────────────────────────────────────
insert into public.messages (id, channel_id, author, body, seq, created_at)
select ('5eed0000-0000-4000-8008-00000000000' || m.n)::uuid,
       ch.id, m.author, m.body, public.next_message_seq(ch.id),
       now() - make_interval(mins => 10 - m.n)
from (values
  (1, '5eed0000-0000-4000-8000-000000000001'::uuid, 'Kicking off the roadmap board.'),
  (2, '5eed0000-0000-4000-8000-000000000002'::uuid, 'I moved the perf items into Backlog.'),
  (3, '5eed0000-0000-4000-8000-000000000003'::uuid, 'Picking up the next three cards.'),
  (4, '5eed0000-0000-4000-8000-000000000001'::uuid, 'Thanks — ping [Mia Member](team:' || public.person_of('5eed0000-0000-4000-8001-00000000000a', '5eed0000-0000-4000-8000-000000000003') || ') when done.'),
  (5, '5eed0000-0000-4000-8000-000000000003'::uuid, 'Will do.')
) as m(n, author, body)
join public.channels ch
  on ch.kind = 'board' and ch.board_id = '5eed0000-0000-4000-8003-000000000001'
order by m.n;

insert into public.messages (id, channel_id, author, body, seq)
select '5eed0000-0000-4000-8008-0000000000b1', ch.id, '5eed0000-0000-4000-8000-000000000006',
       'Hello from workspace B.', public.next_message_seq(ch.id)
from public.channels ch
where ch.kind = 'board' and ch.board_id = '5eed0000-0000-4000-8003-00000000000b';

insert into public.messages (id, channel_id, author, body, seq, created_at)
select ('5eed0000-0000-4000-8009-00000000000' || m.n)::uuid, ch.id, m.author, m.body, public.next_message_seq(ch.id),
       now() - make_interval(mins => 10 - m.n)
from (values
  (1, '5eed0000-0000-4000-8005-000000001001'::uuid, '5eed0000-0000-4000-8000-000000000001'::uuid, 'What is the scope here?'),
  (2, '5eed0000-0000-4000-8005-000000001001'::uuid, '5eed0000-0000-4000-8000-000000000003'::uuid, 'Just the API half for now.'),
  -- Card comments are open to viewers (board chat is not).
  (3, '5eed0000-0000-4000-8005-000000004001'::uuid, '5eed0000-0000-4000-8000-000000000004'::uuid, 'Read and acknowledged.'),
  (4, '5eed0000-0000-4000-8005-00000000b001'::uuid, '5eed0000-0000-4000-8000-000000000006'::uuid, 'Workspace B comment.')
) as m(n, card, author, body)
join public.channels ch on ch.kind = 'card' and ch.card_id = m.card
order by m.n;

-- ── notifications ───────────────────────────────────────────────────────
-- One per workspace for Mia, so a workspace-scoped (and an account-only)
-- connection's list_notifications is observable — see the A-26 test.
-- One for Olivia on the perf fixture's board 1 (card 1001): the perf
-- journey's notification → card open leg (card #139) clicks it — read or
-- unread, the bell panel lists it either way.
select public.notify((select jsonb_agg(to_jsonb(x)) from (
values
  ('5eed0000-0000-4000-800a-0000000000a1', '5eed0000-0000-4000-8000-000000000003', 'mention',
   '5eed0000-0000-4000-8003-000000000001', null, '5eed0000-0000-4000-8000-000000000001',
   'Thanks — ping Mia Member when done.'),
  ('5eed0000-0000-4000-800a-0000000000b1', '5eed0000-0000-4000-8000-000000000003', 'assignment',
   '5eed0000-0000-4000-8003-00000000000b', '5eed0000-0000-4000-8005-00000000b001',
   '5eed0000-0000-4000-8000-000000000006', null),
  ('5eed0000-0000-4000-800a-0000000000c1', '5eed0000-0000-4000-8000-000000000001', 'mention',
   '5eed0000-0000-4000-8003-000000000001', '5eed0000-0000-4000-8005-000000001001',
   '5eed0000-0000-4000-8000-000000000003', 'Seed: Olivia, this card is the perf journey''s target.')
) as x(id, user_id, kind, board_id, card_id, actor_id, body)));

-- ── MCP tokens (all Mia's) ──────────────────────────────────────────────
-- Stored the way the edge function stores them: hex SHA-256 of the
-- presented bearer. The plaintexts below are local-stack fixtures —
-- useless anywhere else, since the hashes exist only in a db-reset
-- database:
--   orb_seed_legacy_local_only    unscoped legacy (every op, every workspace)
--   orb_seed_ws_alpha_local_only  per-workspace: workspace A + account bucket
--   orb_seed_account_local_only   account-only: just the "*" bucket
insert into public.api_tokens (id, user_id, name, token_hash, workspace_scope, allowed_ops, workspace_ops) values
  ('5eed0000-0000-4000-8007-000000000001', '5eed0000-0000-4000-8000-000000000003', 'seed: legacy unscoped',
   encode(sha256('orb_seed_legacy_local_only'::bytea), 'hex'), null, null, null),
  ('5eed0000-0000-4000-8007-000000000002', '5eed0000-0000-4000-8000-000000000003', 'seed: workspace A',
   encode(sha256('orb_seed_ws_alpha_local_only'::bytea), 'hex'), null, null,
   jsonb_build_object(
     '5eed0000-0000-4000-8001-00000000000a', jsonb_build_array(
       'get_me', 'list_workspaces', 'list_boards', 'get_board', 'get_board_full', 'get_cards',
       'list_board_messages', 'list_comments', 'search', 'create_card', 'update_card', 'move_card',
       'add_comment', 'post_board_message', 'list_tags', 'list_teams', 'list_workspace_members'),
     '*', jsonb_build_array('get_me', 'list_workspaces', 'list_notifications', 'mark_notification_read'))),
  ('5eed0000-0000-4000-8007-000000000003', '5eed0000-0000-4000-8000-000000000003', 'seed: account only',
   encode(sha256('orb_seed_account_local_only'::bytea), 'hex'), null, null,
   jsonb_build_object('*', jsonb_build_array(
     'get_me', 'list_workspaces', 'list_notifications', 'mark_notification_read',
     'mark_notification_unread', 'mark_all_notifications_read')));

-- ── creation limits: relaxed for this stack (card #116) ─────────────────
-- Migration 0118 seeds the REAL ceilings (3 workspaces an hour, 5
-- boards a minute, … — docs/standards/security.md). This seed raises
-- them out of the way so the local and CI stack can do what it exists
-- for: the pgTAP suites and the e2e/perf journeys create many rows
-- quickly as the same signed-in person, which a hosted project must
-- refuse. This file never reaches a hosted project (see the header:
-- deploys push migrations without --include-seed), and the limits
-- table itself is closed to every API role (no privileges, no RLS
-- policies), so a signed-in person cannot change a ceiling anywhere —
-- only this seed, a migration, or a maintainer's SQL console can.
update public.rate_limits set max_count = 1000000;
