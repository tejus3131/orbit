-- Demo data for trying the app locally: one realistic workspace beside
-- the test fixtures in seed.sql. Applied by `supabase db reset`, never
-- to a hosted project. Nothing in tests depends on it; it uses its own
-- accounts so the fixtures' view is unchanged. Keep it loading when the
-- schema changes.
--
-- Sign in as demo@example.test (the link arrives in Mailpit, :54324).
-- Ids start with de300000; the fourth group names the entity type, as in
-- seed.sql.

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change, email_change_token_new
)
select ('de300000-0000-4000-8000-00000000000' || u.n)::uuid,
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       u.email, '', now(), now(), now(),
       '{"provider":"email","providers":["email"]}', jsonb_build_object('name', u.name),
       '', '', '', ''
from (values
  (1, 'demo@example.test',  'Dana Reyes'),
  (2, 'marco@example.test', 'Marco Silva'),
  (3, 'lena@example.test',  'Lena Fischer'),
  (4, 'priya@example.test', 'Priya Nair'),
  (5, 'kenji@example.test', 'Kenji Mori')
) as u(n, email, name);

insert into auth.identities (id, provider_id, user_id, identity_data, provider, created_at, updated_at)
select u.id, u.id::text, u.id,
       jsonb_build_object('sub', u.id, 'email', u.email, 'email_verified', true, 'phone_verified', false),
       'email', now(), now()
from auth.users u
where u.id::text like 'de300000-%';

insert into public.workspaces (id, name, slug) values
  ('de300000-0000-4000-8001-000000000001', 'Lumen Studio', 'lumen-studio');

select public.join_workspace('de300000-0000-4000-8001-000000000001',
       ('de300000-0000-4000-8000-00000000000' || m.n)::uuid, m.role)
from (values (1, 'owner'), (2, 'admin'), (3, 'member'), (4, 'member'), (5, 'member')) as m(n, role);

-- ── teams ───────────────────────────────────────────────────────────────
insert into public.teams (id, workspace_id, name, description)
select ('de300000-0000-4000-8002-00000000000' || t.n)::uuid,
       'de300000-0000-4000-8001-000000000001', t.name, t.about
from (values
  (1, 'Engineering', 'Builds and runs the product'),
  (2, 'Design',      'Research, interface and brand'),
  (3, 'Marketing',   'Site, launches and content')
) as t(n, name, about);

insert into public.team_members (team_id, user_id, role)
select ('de300000-0000-4000-8002-00000000000' || m.team)::uuid,
       ('de300000-0000-4000-8000-00000000000' || m.person)::uuid, m.role
from (values
  (1, 2, 'admin'), (1, 5, 'member'), (1, 1, 'member'),
  (2, 3, 'admin'), (2, 4, 'member'),
  (3, 4, 'admin'), (3, 1, 'member')
) as m(team, person, role);

-- ── tags ────────────────────────────────────────────────────────────────
insert into public.tags (id, workspace_id, name, description)
select ('de300000-0000-4000-8006-00000000000' || t.n)::uuid,
       'de300000-0000-4000-8001-000000000001', t.name, t.about
from (values
  (1, 'bug',      'Something is broken'),
  (2, 'feature',  'New capability'),
  (3, 'design',   'Needs design work'),
  (4, 'research', 'Find out before building'),
  (5, 'launch',   'Part of the spring launch')
) as t(n, name, about);

-- ── boards, lists, cards ────────────────────────────────────────────────
-- Dana owns the workspace and sees everything; teams get the rest.
do $$
declare
  v_ws    uuid := 'de300000-0000-4000-8001-000000000001';
  v_board uuid;
  v_list  uuid;
  v_card  uuid;
  v_actor uuid;
  v_who   uuid;
  b record;
  c record;
  i int;
  n int := 0;
begin
  for b in
    select * from (values
      (1, 'Product roadmap',    'What we are building this quarter', 1, array['Ideas', 'Next', 'In progress', 'Done']),
      (2, 'Website relaunch',   'New marketing site, live in spring', 3, array['To do', 'Design', 'Build', 'Done']),
      (3, 'Bug triage',         'Reported problems, worst first',     2, array['New', 'Confirmed', 'Fixing', 'Fixed']),
      (4, 'Marketing calendar', 'Posts, emails and events',           4, array['Planned', 'Writing', 'Scheduled', 'Published']),
      (5, 'Founder notes',      'Private to Dana',                    1, array['Inbox', 'This week', 'Later', 'Done'])
    ) as t(n, name, about, owner, lists)
  loop
    v_board := ('de300000-0000-4000-8003-00000000000' || b.n)::uuid;
    v_actor := ('de300000-0000-4000-8000-00000000000' || b.owner)::uuid;
    insert into public.boards (id, workspace_id, name, created_by, description)
    values (v_board, v_ws, b.name, v_actor, b.about);
    perform public.log_event(v_actor, 'board.created', 'board', v_board, v_board, null,
                             jsonb_build_object('name', b.name));
    for i in 1..4 loop
      insert into public.lists (id, board_id, name, position)
      values (('de300000-0000-4000-8004-0000000000' || b.n || i)::uuid, v_board, b.lists[i],
              public.allocate_list_position(v_board));
    end loop;
  end loop;

  -- board, list, title, priority, assignee (0 = none), tag (0 = none), description
  for c in
    select * from (values
      (1, 1, 'Calendar view for cards with due dates', null,     0, 2, ''),
      (1, 1, 'Let guests comment without an account',   'low',    0, 4, 'Two customers asked. Find out what they would actually do with it.'),
      (1, 1, 'Weekly summary email',                    'low',    0, 2, ''),
      (1, 2, 'Saved filters on a board',                'medium', 5, 2, E'People rebuild the same filter every morning.\n\n- save by name\n- share with a team'),
      (1, 2, 'Interview five teams about handovers',    'high',   3, 4, 'Book 30 minutes each. Notes go in the comments here.'),
      (1, 2, 'Import from CSV',                         'medium', 0, 2, ''),
      (1, 3, 'Keyboard shortcuts for moving cards',     'high',   2, 2, E'**Goal:** move a card without the mouse.\n\n1. select with arrows\n2. `m` to move\n3. enter to drop'),
      (1, 3, 'Redesign the card drawer',                'urgent', 3, 3, 'The comments are hard to find on small screens.'),
      (1, 3, 'Offline indicator wording',               'low',    1, 3, ''),
      (1, 4, 'Passkey sign-in',                         'high',   2, 2, ''),
      (1, 4, 'Board chat',                              'medium', 5, 2, ''),
      (2, 1, 'Write the pricing page',                  'high',   4, 5, 'One plan for now. Say what is included in plain words.'),
      (2, 1, 'Collect three customer quotes',           'medium', 1, 5, ''),
      (2, 2, 'Homepage hero',                           'urgent', 3, 3, E'Show the product, not an illustration.\n\n- dark and light\n- phone first'),
      (2, 2, 'Illustration style',                      'low',    3, 3, ''),
      (2, 3, 'Move the blog to the new layout',         'medium', 5, 5, ''),
      (2, 3, 'Page speed budget',                       'high',   2, 0, 'Largest paint under two seconds on a mid-range phone.'),
      (2, 4, 'Pick the domain',                         null,     1, 0, ''),
      (3, 1, 'Dragging a card on iPad scrolls the page', 'high',  0, 1, E'**Steps**\n1. open a board on iPad\n2. hold and drag a card\n\n**Expected:** the card moves. **Seen:** the page scrolls.'),
      (3, 1, 'Emoji in a board name looks cut off',     'low',    0, 1, ''),
      (3, 2, 'Notification count stays after reading',  'urgent', 5, 1, 'Seen by two people this week. Reload clears it.'),
      (3, 2, 'Search misses words with accents',        'medium', 2, 1, ''),
      (3, 3, 'Invite link opens the wrong workspace',   'urgent', 2, 1, 'Only when you are already signed in to another one.'),
      (3, 4, 'Dark mode flash on load',                 'medium', 5, 1, ''),
      (3, 4, 'Wrong time zone in emails',               'high',   2, 1, ''),
      (4, 1, 'Launch announcement',                     'high',   4, 5, ''),
      (4, 1, 'Webinar: running a calm sprint',          'medium', 1, 5, ''),
      (4, 2, 'Case study draft',                        'medium', 4, 5, 'Waiting on the numbers from their team.'),
      (4, 3, 'April newsletter',                        null,     4, 0, ''),
      (4, 4, 'Changelog for March',                     null,     1, 0, ''),
      (5, 1, 'Ideas for the offsite',                   null,     1, 0, ''),
      (5, 2, 'Review hiring plan',                      'high',   1, 0, ''),
      (5, 3, 'Look at the annual contract',             'low',    1, 0, '')
    ) as t(board, list, title, priority, assignee, tag, about)
  loop
    n := n + 1;
    v_board := ('de300000-0000-4000-8003-00000000000' || c.board)::uuid;
    v_list := ('de300000-0000-4000-8004-0000000000' || c.board || c.list)::uuid;
    v_card := ('de300000-0000-4000-8005-' || lpad(n::text, 12, '0'))::uuid;
    select public.account_of(created_by) into v_actor from public.boards where id = v_board;
    v_who := case when c.assignee > 0
                  then ('de300000-0000-4000-8000-00000000000' || c.assignee)::uuid end;
    insert into public.cards (id, board_id, list_id, title, description, position, priority,
                              created_by, resolved_at, resolved_by)
    values (v_card, v_board, v_list, c.title, c.about, public.allocate_card_position(v_list),
            c.priority, v_actor,
            case when c.list = 4 then now() end, case when c.list = 4 then v_actor end);
    perform public.log_event(v_actor, 'created', 'card', v_card, v_board, v_card,
                             jsonb_build_object('title', c.title));
    if v_who is not null then
      insert into public.card_assignees (card_id, team_id)
      values (v_card, public.person_of(v_ws, v_who));
    end if;
    if c.tag > 0 then
      insert into public.card_tags (card_id, tag_id)
      values (v_card, ('de300000-0000-4000-8006-00000000000' || c.tag)::uuid);
    end if;
  end loop;
end $$;

insert into public.board_access (board_id, team_id, access)
select ('de300000-0000-4000-8003-00000000000' || a.board)::uuid,
       ('de300000-0000-4000-8002-00000000000' || a.team)::uuid, a.access
from (values
  (1, 1, 'edit'), (1, 2, 'edit'), (1, 3, 'view'),
  (2, 2, 'edit'), (2, 3, 'edit'),
  (3, 1, 'edit'),
  (4, 3, 'edit'), (4, 2, 'view')
) as a(board, team, access);

-- ── conversations ───────────────────────────────────────────────────────
insert into public.messages (channel_id, author, body, seq, created_at)
select ch.id, ('de300000-0000-4000-8000-00000000000' || m.author)::uuid, m.body,
       public.next_message_seq(ch.id), now() - make_interval(mins => m.ago)
from (values
  (1, 1, 'Roadmap is up to date for this quarter. Shout if something is missing.', 1500),
  (1, 3, 'Drawer designs are nearly there, showing them Thursday.', 240),
  (1, 2, 'Shortcuts are behind a flag, try them when you get a minute.', 55),
  (1, 5, '[Dana Reyes](team:' || public.person_of('de300000-0000-4000-8001-000000000001', 'de300000-0000-4000-8000-000000000001') || ') can you check the filter wording?', 20),
  (2, 4, 'Pricing copy is drafted.', 300),
  (2, 3, 'Hero options are in the card.', 90),
  (3, 2, 'Invite link bug is mine today.', 130),
  (3, 5, 'Notification count: I can reproduce it.', 45)
) as m(board, author, body, ago)
join public.channels ch
  on ch.kind = 'board' and ch.board_id = ('de300000-0000-4000-8003-00000000000' || m.board)::uuid
order by m.ago desc;

insert into public.messages (channel_id, author, body, seq, created_at)
select ch.id, ('de300000-0000-4000-8000-00000000000' || m.author)::uuid, m.body,
       public.next_message_seq(ch.id), now() - make_interval(mins => m.ago)
from (values
  ('Redesign the card drawer', 3, 'First pass: comments move beside the description.', 400),
  ('Redesign the card drawer', 1, 'Like it. What happens on a phone?', 350),
  ('Redesign the card drawer', 3, 'Two tabs. [Dana Reyes](team:' || public.person_of('de300000-0000-4000-8001-000000000001', 'de300000-0000-4000-8000-000000000001') || ') mock-up tomorrow.', 80),
  ('Notification count stays after reading', 5, 'Happens when two tabs are open.', 200),
  ('Notification count stays after reading', 2, 'That matches. The second tab never hears about it.', 150),
  ('Homepage hero', 4, 'Option B says what we do faster.', 100),
  ('Interview five teams about handovers', 3, 'Three booked so far.', 600)
) as m(title, author, body, ago)
join public.cards c on c.title = m.title and c.id::text like 'de300000-%'
join public.channels ch on ch.kind = 'card' and ch.card_id = c.id
order by m.ago desc;

select public.notify((select jsonb_agg(to_jsonb(x)) from (
select 'de300000-0000-4000-8000-000000000001', m.kind, c.board_id, c.id,
       ('de300000-0000-4000-8000-00000000000' || m.actor)::uuid, m.body
from (values
  ('mention',    'Redesign the card drawer', 3, 'Two tabs. Dana Reyes mock-up tomorrow.'),
  ('assignment', 'Offline indicator wording', 2, null),
  ('assignment', 'Review hiring plan', 1, null)
) as m(kind, title, actor, body)
join public.cards c on c.title = m.title and c.id::text like 'de300000-%'
) as x(user_id, kind, board_id, card_id, actor_id, body)));

-- Status lives on the person teams now (0145); the seating flag lets
-- the seed write the system-managed rows.
select set_config('orbit.seating', 'on', true);
update public.teams t
   set status_emoji = s.emoji, status_label = s.label
  from (values
    ('de300000-0000-4000-8000-000000000002'::uuid, '🎧', 'Focusing'),
    ('de300000-0000-4000-8000-000000000003'::uuid, '🎨', 'In design review')
  ) as s(account_id, emoji, label)
 where t.kind = 'person' and t.account_id = s.account_id;
select set_config('orbit.seating', '', true);
