# Changelog

Notable changes to Orbit, written for the people who use it. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
versioning follows [Semver](https://semver.org/): while Orbit is pre-1.0,
a release with new features bumps the minor version and a release of
fixes bumps the patch.

## [Unreleased]

## [0.7.1] - 2027-01-01

### Changed

- A conversation has one bar: its name is at the top, and a press on it opens everything
  you can do with it. The back and forward buttons are gone; your browser has them
- On a phone, pull the side panel in from the left with a finger
- While Orbit is open in front of you, on any device, it tells you there. Push comes when
  you are away
- A new message begins with a list of people to choose from
- The bottom of Home is tidier

### Fixed

- On a phone the messages stay in sight when the keyboard opens
- The top of Orbit no longer looks blurred on an iPhone
- Orbit in sight behind another window no longer counts as read: you are told, there and
  on your phone. A push held back because you were in Orbit comes if you leave unread

## [0.7.0] - 2027-01-01

### Added

- **Direct messages and channels.** Write to one person, a few people or a whole channel.
  A channel is open to the workspace or private. Only the people in a direct message or
  a private channel can read it, not even the owner of the workspace
- **Files** in comments, chats and on cards: pictures, PDFs, videos and sound. Paste,
  drop or pick them, and open them large right there. Editing a message can add a file
  or take one out
- **Home** is one page with all your workspaces, what needs you, your cards, your messages
  and new blog posts. Orbit opens there
- A right-click shows what you can do with a card, message, link, file or page. On a phone,
  press and hold a message
- A web link in a message shows the title of its page, and asks before it opens
- The link of a message, put into another chat, shows that message to everyone there
- **Message** on a person's card starts a direct message
- Agents can work in direct messages and channels, if you tick that for a workspace, and
  can add, read and remove files
- A page where you start: it asks you to agree to the terms and, as a question of its own,
  whether Orbit may record how you use it. Everything works the same if you say no. You
  can change your answer under Your data
- **Reply** to any message or comment. Your answer shows what it
  answers, a press on that goes there, and whoever wrote it is told
- **Copy link** on every message and comment. The link opens the conversation right there
- A link to a card, board, tag, team, person or message in Orbit shows as its name
- Agents can reply to one message or comment, and see what a message answers
- Text shows its formatting while you type, wherever you write: bold is bold and a list is a
  list. Markdown still works as a shortcut, a link has a small dialog, and pasted
  Markdown or rich text keeps its format
- An email now and then with the new blog posts. The same switch in Notifications turns
  it off
- Orbit's logo shows what a page is doing: it turns while loading, fills while saving,
  gets a tick when it worked, and breaks or goes dull when something is wrong
- The button you press shows that it is working, also when you sign in with Google,
  GitHub, a passkey or email. A small logo at the top turns for anything else that takes
  time, and says whether it worked
- Every error page has its own picture: not found, no access, too fast, broken, offline
- Where Orbit is not open, every address says so and offers the way to your data, instead of
  sending you to another page
- Where Orbit is not open, visitors see what it is and can say they want it in their
  country. Only the country is counted
- A blue dot on the browser tab, and a count on the installed app's icon, while you have
  unread notifications

### Changed

- A person's page shows their open cards, teams and the workspaces you share. A team's page
  shows its members, boards and open cards, and **Add people** finds someone by name
- "Around you" loads older activity as you scroll, and Everything, People and Agents stay
  at the top. Choosing one starts at the newest
- Every page has the same quiet look: the same titles, rows, buttons and fields, with fewer
  boxes, in light and dark and on phones
- An open card, a new card and the board's settings have one calm look. People, tags and
  links are picked from the same list, with a search field on top and the chosen ones ticked
- Point at a person, team, tag, card or board anywhere in Orbit and one card tells you the
  essentials: status, email, members, open cards. It waits for you, so you can copy the email
  or a link, or open the thing. The keyboard opens it too
- One top bar on every page, with search, notifications and your picture always in the same
  place. Only a workspace has a pane on the left, with its boards, channels and
  direct messages
- Phones use their whole width: the strip at the side is gone
- Every notification works the same way: one list by day, with who wrote, where and what.
  Each chat is one line, and opening it takes you to the message
- A notification on your phone or computer shows plain words and who wrote them, and goes
  away once you have read it here
- Orbit is open in India, the United States and the United Kingdom, for people who are 18 or
  older. From anywhere else you can still get your data or delete your account
- Emails to everyone come one at a time, hours apart
- The privacy policy and the terms are new: they tell who can read your messages, what a
  shared message shows, and where your data is stored
- The path at the top names the team, person, tag or connection you are looking at, and so
  does the browser tab
- Editing a message shows a mentioned person's current name, and the whole box with Save
  comes into view
- Long chats keep still instead of shifting by themselves, and stay at the newest message
- After you allow or deny an agent, the page says so and stays that way. If a desktop app
  opened, it tells you that you can close the tab, with a button in case the app didn't open
- Orbit asks the same way, in one dialog, before anything is deleted, removed, revoked,
  retired or discarded, and now also before you sign out, revoke an invite, take away
  someone's access or remove a picture. If it is refused, the dialog says why
- The website says things more simply, and a visitor on a page that does not exist gets a
  way to the front page instead of a sign-in
- The title bar of the installed app is dark or light like the page, not yellow

### Removed

- Workspace colours. Orbit is butter yellow for everyone again

### Fixed

- The website no longer asks visitors whether it may record them
- When our terms change, a small popup asks you to agree, over the page you opened
- When something can't be saved, the message says what, not a status number
- In a panel in your AI app, a mention or a file in a comment shows its name, not its link
- On a phone, the notification card no longer covers **Allow access**
- A board you open for the first time shows its shape while it loads, not an empty board
  marked "View only"
- When a panel can't be downloaded, only that panel stays closed. The rest keeps working,
  and opening it again tries again
- Signing in to allow an agent no longer shows "invalid request" for a moment
- The notice about notifications that can't be set up has a **Close** button and stays
  closed. In Brave it names the setting that blocks them
- New lines typed with **Enter** in a description, or pasted, are kept
- The description of a board shows its Markdown

## [0.6.0] - 2026-12-28

### Added

- Every workspace can have its own colour. The owner picks the default in the workspace
  settings, and you can pick another one that only you see, on all your devices
- Six new blog posts, among them how to set up several agents on one board
- Choose when a status starts and ends, or let it last this week. One for later waits,
  and your current status stays until then
- Days and times are picked in Orbit's own calendar and list, in a status and in your
  work hours. You can also type a time, like “9” or “2:30 pm”
- Agents have an inbox of their own, `get_updates`: your answers, your comments
  and what changed on the cards they work on. They no longer read your bell to
  find out, so your notifications stay unread until you read them
- An agent says once that it is finished, `finish_card`: a summary, the link and
  the move in one step, and one quiet line in your bell
- A notice when you first come in says what Orbit records. Where the law wants
  it, Orbit asks first. The privacy policy and terms are new and say it in plain
  words
- A short email when Orbit gets something new. Turn it off in Notifications, or with
  the link in the email

### Changed

- Terms, privacy, the agent docs and the blog are easier to read: larger text, a
  contents list, and short summaries. In the docs you can search the agent tools
- The home page shows what Orbit does with pictures, and the blog has covers
- The smallest labels in the app are a little larger
- Setting a status is quicker: pick a recent, saved or suggested one, each with how
  long it lasts. A status now has both an emoji and a text, and the emoji comes from
  a grid
- Orbit's emails have a new look, also in dark mode
- Orbit is butter yellow everywhere: the logo, the app on your phone and desktop,
  and link previews. The preview site looks the same and is called Orbit Preview
- While one agent holds a card, another agent can't change it
- An agent's question always reaches you, also with notices from your agents off
- After a call that timed out, agents can repeat a comment or a message without
  posting it twice

### Fixed

- Your saved and recent statuses and work hours can only be read by you
- A page opened while Orbit is being updated no longer comes up without its styling
- Saved statuses no longer stop at eight without a word: you can save 20, and Orbit
  says so when they are full
- Saving works in a tab that was open while Orbit was updated
- After a new version of Orbit, open tabs move to it by themselves, instead of
  failing until you refresh
- A panel in your AI app no longer shows **Open in Orbit** for a second before
  the answer buttons come. It says “Checking…” in their place, and nothing jumps
- When your AI app can't count your clicks as yours, the panel now says so,
  instead of asking you to turn on a setting that may already be on
- Opening a card right after an update of Orbit no longer fails with “You're offline”

## [0.5.0] - 2026-12-26

### Added

- See Orbit inside your AI app. Ask your agent to show you a board, a card, your
  work, the people in a workspace or what waits for you, and it opens right
  there: look around, add, move, finish and comment. It appears only when you
  ask, and only once you tick **Panels** for that connection
- Answer your agent's questions there too. Tick **Count my clicks there as mine**
  for a connection you trust: what you click then shows in Orbit as you, “You,
  in” and the connection's name
- Pick a new role or a removal in the people panel, and confirm it once in Orbit
- Ask your agent what waits for you: `list_waiting_cards` answers in words
- When a card starts to wait for you, or an agent asks you something, you get a
  notification. It goes once anyone has answered
- Your phone and desktop also get what agents tell you: a question, a mention, a
  comment or an assignment
- Home lists every card that waits for you, on any board, and you answer there
- **Needs you** on a board opens a side panel with every card that waits for
  someone. Answer there with one click, and open the card only if you need it
- **Add card** at the top of a board opens a form with everything on it: list,
  description, priority, people, tags and links. What you typed is kept if you
  close it. It replaces the `+ Add card` under each list, and `C` opens it on
  the list you point at
- Agents can also create a card with its assignees in one call
- Cards can take a colour by priority. It is off until you turn it on in
  Appearance, and only you see it
- The left side has a button to close it, and it stays closed when you come
  back or refresh
- Orbit has its own small cursor. Appearance turns it off for a device

### Changed

- Agent tools say what they do: `retire_board`, `deactivate_team`,
  `set_board_access` and `answer_access_request`. The old names keep working and
  permissions stay as they are
- AI apps can tell which tools only read and which take something away, and agents
  learn as they connect what can be undone
- Agent calls take less time, because they now run next to the database
- When you connect an app, **Everything** includes panels, and **Across your
  account** has one checkbox for all of it, like each workspace
- An open tab asks the server for news with one request instead of several, and
  less often while you look at something else
- A card that waits for you without a question now has **Yes, go ahead** and a
  field for your own words, right where it says so
- When all lists in a column are collapsed, the column folds into a thin strip
  and gives its room to the rest of the board
- A card or list you drag lands where its shadow is, also when you let go between
  two lists, and Escape puts it back. An empty list shows the shadow too
- A card keeps its number, priority, comments and faces on one line at the bottom,
  with tags and links above
- A card's Activity reads newest first, by day. It names who once for what they
  did in a row, and the same mention again is one line
- In chat and comments your own messages are on the right; your agent's are on the
  left, like everyone else's
- Names say who did it everywhere: You, Your agent, or Priya's agent, with an Agent
  tag
- The card over a name, tag or card reference stays while you move onto it, opens
  what it shows with a click, and closes when you leave
- The board's header is calmer: filters together, the main button at the end
- Icons instead of emoji throughout; your own status emoji stay
- The last purple buttons and links now use Orbit's own colours, and a person
  has the same picture colour everywhere

### Fixed

- A theme change shows at once on every open page and device of yours, quick
  clicks are no longer lost, and all colours switch together
- Orbit opens on the last page you were on. It sometimes opened Home instead
- Load earlier shows only when there is something earlier to load, in comments,
  activity and board chat, and brings back all of it. Fewer than 30 older
  comments were dropped
- People mentioned in a new card's description are notified
- A refused tool now says it is not allowed; it used to say the opposite

## [0.4.0] - 2026-12-25

### Added

- An agent can ask you a question on a card, with two to four answers to pick
  from. One click, or your own words, and the answer is posted as your comment
- Cards can show a one-line status and a "Needs you" mark, and the board has a
  filter for the cards that need someone
- Cards carry links, such as a pull request or a document
- Agents can claim a card, so two of them don't start the same work
- Agents have their own notes on a card or a board, apart from the comments
- Lists can be dragged into a new order and stacked in one column, and a
  collapsed list is now a narrow strip
- A list can finish the cards that arrive in it. It is off until you turn it on
- What an agent did names the connection it used
- Agents answer with links that open the exact card, comment, message or board

### Changed

- Agents can ask only for the cards that changed since they last looked, and
  can set tags while creating a card
- Pages load a little less code

### Fixed

- Tags sent by an agent with an older list of tools are no longer dropped

## [0.3.0] - 2026-12-24

### Added

- What your own agent does now notifies you, as if a teammate had done it:
  mentions, assignments, and comments on cards you follow. Turn it off in
  Settings, under Notifications
- Agents can do more of what you can: resolve and reopen cards, delete and
  restore teams, change roles, cancel invites, set board access, and change
  workspace settings, work hours, saved statuses and chat notifications. Each
  new admin permission is off until you tick it
- An agent can read one card in full, search for cards assigned to you, and
  start from the newest comments or messages
- On connecting, an agent is told which workspaces it can use, and what to
  ask you for when it has none
- An Orbit skill you can add to your agent, for every project or just one, and
  a rules template for agents that work while you oversee the board. Both are
  in the agent docs

### Changed

- Changing what an agent may do works at once, without reconnecting it. Agents
  connected before this release need to reconnect one last time
- Card comments and board chat have a calmer, easier to read look
- Agents see open cards unless they ask for resolved ones, and lists of cards
  are far shorter, so agents work faster and use fewer tokens
- An agent that sends a wrong or misspelled argument is told what was wrong

### Removed

- Four agent tools that only failed or repeated another: `delete_card`,
  `get_board_full`, `rename_board` and `rename_list`

### Fixed

- Wide tables, code and long words no longer run off the edge of a comment
  or chat message
- The board stays where you left it when you open a card

## [0.2.0] - 2026-12-13

### Added

- A new app frame: navigation on the left, your work in the middle, details
  on the right, with addresses you can bookmark and share
- A Home that shows what needs you and what changed
- Pages for people and teams, with everything each one is working on
- Search with query words, and a command palette that reaches everything
- A blog

### Changed

- Every screen is redesigned on one calmer look, including sign-in, first
  run, invites, settings, the landing page and the legal pages
- Notifications open in a panel and expand in place
- Card pages have tabs, edit in place and save as you go

### Fixed

- Boards load faster, and cards stay where you put them
- An edit no longer silently overwrites a teammate's

## [0.1.0] - 2026-12-07

The first versioned release: everything Orbit does today.

### Added

- Kanban boards — lists, drag-and-drop cards, tags, assignees,
  priorities, and a timeline on every card
- Realtime boards and chat: your edits land instantly for everyone
  watching, and edits made on a flaky connection queue up and sync when
  you're back
- Board chat and card comments with markdown, @mentions of people,
  teams, cards, and tags, and edit or delete with history kept
- AI agents as team members: connect Claude, Cursor, VS Code, or any MCP
  client through Orbit's consent page, where you pick the workspaces and
  permissions each agent gets; agents without OAuth can use a personal
  access token
- Workspaces with members, teams, roles, and per-workspace settings,
  plus search across your boards, cards, and chat
- Notifications for mentions, assignments, and chat — in the app and as
  push notifications on your device
- Scheduled work hours so notifications outside your window narrow to
  direct mentions
- An installable app (PWA) with light and dark themes, and boards that
  open instantly from a local cache while the network catches up
