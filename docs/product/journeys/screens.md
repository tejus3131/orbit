# Where things live

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** a screen, panel or navigation entry changes  
**Purpose:** Decide where anything goes (left, top, middle, right or overlay) so no later screen invents its own place.

Marks: **(new)** needs something Orbit does not have today.

## The placement rule

Ask what the person is doing with the thing. The first "yes" wins.

| Question                                    | It goes                | Examples                                            |
| ------------------------------------------- | ---------------------- | --------------------------------------------------- |
| Is it a place you **go to**?                | left pane              | Home, boards, People, Tags, you                     |
| Is it about **where you are** right now?    | top bar                | back, title, who's here, filter, chat, search, bell |
| Do you **work in it**?                      | middle                 | Home, a board, a tag, people, settings              |
| Do you **look at it beside your work**?     | right panel            | a card, chat, notifications, search results         |
| Do you **decide, then it's gone**?          | overlay                | command palette, menu, dialog                       |
| Did something **happen that you can undo**? | toast, over the middle | "Finished #12 · Undo"                               |

Three things never move: the left pane's order, the bell (far right) and
search (just left of it).

## The frame

Signed-in pages share one frame ([ADR-0036](../../decisions/0036-navigation-and-app-frame.md)):
the left pane and the middle always, the right panel only when something is
opened. Public pages (`/`, `/auth`, `/terms`, `/privacy`, `/contact`, later `/blog`,
`/docs`, `/invite`, `/mcp/authorize`) have no panes. Every other address needs
a session: signed out, it goes to `/auth` and comes back after sign-in.

```
┌ left ──────────┬ ← →                      [ Search or jump ⌘K ]  Bell ┐
│ ⌂ [A] [B] +    ├ middle ──────────────────────┬ right panel ─────────┤
│ Acme         ⚙ │ the thing you work in        │ one thing at a time  │
│ Boards       + │                              │                      │
│  Roadmap       │                              │                      │
│ Channels     + │                              │                      │
│  # general     │                              │                      │
│ Direct msgs  + │                              │                      │
│  Olivia        │                              │                      │
│ You            │                              │                      │
└────────────────┴──────────────────────────────┴──────────────────────┘
```

**The address decides the left pane:** your account under `/home`,
otherwise the workspace of what is shown.

| Left pane at `/home`                               | Left pane in a workspace                 |
| -------------------------------------------------- | ---------------------------------------- |
| squares: Home, workspaces (a dot is unread), new   | the same squares                         |
| invites, while there are any                       | its name; a gear: People, Tags, Settings |
| direct messages of all workspaces                  | Boards, Channels, Direct messages        |
| boards you used lately                             |                                          |
| the account sections, while you are in one of them |                                          |
| You                                                | You                                      |

([ADR-0055](../../decisions/0055-the-left-pane-is-places-and-conversations.md))

| Thing                                         | Its one home                      | Key          |
| --------------------------------------------- | --------------------------------- | ------------ |
| Switch workspace                              | squares, top of left pane         |              |
| Home                                          | left pane, first                  | `G` `H`      |
| Channels, direct messages                     | left pane                         |              |
| Boards, new board                             | left pane                         | `[` hides it |
| People and teams, tags, workspace settings    | gear beside the workspace's name  |              |
| Sprints (later, #198)                         | left pane, above Boards           |              |
| You: profile, status, theme, agents, sign out | bottom of left pane               |              |
| Search and every action                       | the search box, top right         | `⌘K`         |
| What is waiting on you                        | bell, far right                   | `G` `N`      |
| Back and forward through where you were       | top bar, left                     | browser keys |
| Offline, saving, something didn't save        | top bar, only while true          |              |
| Update ready, install Orbit                   | bottom of left pane, only if true |              |

## The middle: one page at a time

| Page               | Address                              | Before stage 3           |
| ------------------ | ------------------------------------ | ------------------------ |
| Home               | `/home`                              | none                     |
| Your account       | `/home/:section`                     | `/profile`               |
| One agent          | `/home/agents/:id`                   | `/connection/:id`        |
| Workspace overview | `/w/:ws`                             | `/` (a list of boards)   |
| People and teams   | `/w/:ws/people`                      | `/w/:ws/members`         |
| Tags, one tag      | `/w/:ws/tags`, `…/tags/:tag`         | same                     |
| Workspace settings | `/w/:ws/settings`                    | inside the members page  |
| Board              | `/w/:ws/b/:board`                    | `/b/:board`              |
| A card, expanded   | `/w/:ws/b/:board?card=:id&view=full` | none (stage 4)           |
| A person           | `/w/:ws/p/:person`                   | `/p/:person`, `/u/:user` |
| One team           | `/w/:ws/t/:team`                     | `/t/:team`               |
| A channel          | `/w/:ws/c/:channel` (with channels)  | none                     |
| All search results | `/search` until `?find=` (stage 4)   | `/search`                |

Old addresses forward to the new ones, including links already sent. The short
forms `/b/:id`, `/t/:id`, `/p/:id` and `/u/:id` stay as **entry addresses**: a
notification, a push, a chip or an old email names the thing without its
workspace, so the app looks the workspace up and replaces the address with the
canonical one. `/open` is where the installed app and the landing page's button
start: it opens the last page, or Home if the device doesn't answer in two
seconds. `/s/:code` is a shared link.

## The right panel

1. It holds **one** thing.
2. **Places** stay until you close them: a card, a board's chat, a board's
   settings, pinned search results. They survive switching boards. A card
   from another board names its board.
3. **Glances** sit on top and leave nothing behind: notifications, a peek
   at a person, tag or team. Closing one brings back what was under it.
4. It sits beside the middle and never dims or blocks it. Today it covers
   the board with a backdrop.
5. Width is drag-resizable and remembered on the device, as today.
6. `Esc` closes the top-most thing: menu, dialog, text field, glance,
   panel.
7. Text you typed is still there when you return.

### Expand **(new)**

A card or chat has an **Expand** button (`F`). It fills the middle and
right; the left pane stays. The same button, `Esc` or back shrinks it.
It is part of the address, so refresh and shared links keep it. Expanded,
a card shows Details beside Comments instead of tabs.

### Pinned results **(new)**

"See all results" from the palette puts the results in the right panel.
Picking one shows it **expanded in the middle**, while the list stays.
`↑` `↓` walks the list.

## What each screen holds

| Screen             | Shows                                                               | Hidden until asked               |
| ------------------ | ------------------------------------------------------------------- | -------------------------------- |
| Home               | Continue, Needs you, Your cards, Recent boards                      | settings                         |
| Workspace overview | boards, what happened here                                          |                                  |
| Board              | lists, cards                                                        | settings, access, finished cards |
| Card face          | number, title, priority, up to three of: people, comments, tags     | description, history             |
| Card               | number, title, list, Finish, then **Details · Comments · Activity** | empty fields (one "+ add" line)  |
| Chat               | messages, composer, how loud                                        | member list                      |
| People             | members and roles, pending invites, teams, Invite                   | danger actions                   |
| Person             | name, photo, status, teams, their open cards, activity              | email, unless you may see it     |
| Tags               | tags with counts; one tag shows **Cards · History**                 |                                  |
| You                | profile, notifications, appearance, security, agents, your data     | delete account                   |
| Workspace settings | name, colour, rules, retired boards, history                        | delete workspace                 |

Today the card has two tabs, **Chat** and **Settings**, and the title is
only editable under Settings.

## Colour **(new)**

Each workspace has one colour, butter yellow by default. The owner sets
the default; each member may pick their own. Surfaces are almost pure
white or black with a faint trace of it; selected things are a grey; the
bright colour is only for selection borders, main buttons and badges.
Details are in the [RFC](../../rfcs/2026-12-ui-redesign-foundations.md).

## Widths

| Window    | Left                         | Right panel       |
| --------- | ---------------------------- | ----------------- |
| 1200+     | open                         | beside the middle |
| 840–1199  | button while the panel is on | beside the middle |
| 600–839   | button; opens over           | over the middle   |
| under 600 | button; opens over           | the whole screen  |

On a phone the middle is what you see. A button at the start of
the top bar opens the left pane over it, and nothing stays at the side
([ADR-0048](../../decisions/0048-no-side-strip.md)). The
top bar keeps back, search and the bell. There is no bottom tab bar.
