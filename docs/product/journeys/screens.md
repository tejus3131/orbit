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

```
┌ left ──────────┬ ← →  Roadmap  (faces)   Filter Chat …  [ Search ⌘K ]  Bell ┐
│ Acme ▾         ├ middle ──────────────────────────────┬ right panel ───────┤
│ Home           │ the thing you work in                │ one thing at a time│
│ Boards         │                                      │                    │
│  Roadmap       │                                      │                    │
│ + New board    │                                      │                    │
│ People · Tags  │                                      │                    │
│ You            │                                      │                    │
└────────────────┴──────────────────────────────────────┴────────────────────┘
```

| Thing                                             | Its one home                      | Key          |
| ------------------------------------------------- | --------------------------------- | ------------ |
| Switch workspace, workspace settings              | workspace name, top of left pane  |              |
| Home **(new)**                                    | left pane, first                  | `G` `H`      |
| Boards, new board                                 | left pane                         | `[` hides it |
| People and teams, tags                            | left pane                         |              |
| Sprints (later, #198)                             | left pane, above Boards           |              |
| You: profile, status, theme, agents, sign out     | bottom of left pane               |              |
| Search and every action **(new)**                 | the search box, top right         | `⌘K`         |
| What is waiting on you                            | bell, far right                   | `G` `N`      |
| Back and forward through where you were **(new)** | top bar, left                     | browser keys |
| Offline, saving, something didn't save            | top bar, only while true          |              |
| Update ready, install Orbit                       | bottom of left pane, only if true |              |

Today: a top bar holds the logo, workspace switcher, failed-writes tray,
bell and your menu. Boards are the page at `/`, search is the page at
`/search`, and there is no shortcut for either.

## The middle: one page at a time

| Page               | Address (proposed)             | Today                   |
| ------------------ | ------------------------------ | ----------------------- |
| Home               | `/home`                        | `/` (a list of boards)  |
| Board              | `/b/:board`                    | same                    |
| A card, expanded   | `/b/:board?card=:id&view=full` | none                    |
| People and teams   | `/w/:ws/people`                | `/w/:ws/members`        |
| One team           | `/w/:ws/teams/:team`           | `/w/:ws/t/:team`        |
| Tags, one tag      | `/w/:ws/tags`, `…/tags/:tag`   | same                    |
| A person           | `/w/:ws/people/:profile`       | `/u/:user`              |
| Workspace settings | `/w/:ws/settings`              | inside the members page |
| You                | `/me/:section`                 | `/profile`              |
| One agent          | `/me/agents/:id`               | `/connection/:id`       |
| All search results | `?find=…` on any page          | `/search`               |

Old addresses keep working and forward to the new ones. Public pages
(`/`, `/docs`, `/legal`, `/sign-in`, `/invite`, `/mcp/authorize`) have no
panes.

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
| Home               | Continue, Needs you, Your cards, Jump back in, Around you           | settings                         |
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

| Window    | Left                       | Right panel       |
| --------- | -------------------------- | ----------------- |
| 1200+     | open                       | beside the middle |
| 840–1199  | rail while the panel is on | beside the middle |
| 600–839   | rail; opens over           | over the middle   |
| under 600 | rail; opens over           | the whole screen  |

On a phone the middle is what you see. The rail opens the left pane. The
top bar keeps back, search and the bell. There is no bottom tab bar.
