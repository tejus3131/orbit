# ADR-0036: One app frame, and the address decides what it shows

**Status:** Accepted; its left pane and its opening on the last page are superseded by [ADR-0060](./0060-only-a-workspace-has-a-left-pane.md) · **Date:** 2026-12-08 · **Card:** #166 · **Implementation:** partial (card tabs, expand, pinned results, glances, board keys and channels arrive with the pages in stage 4)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target · **Last verified:** 2026-12-08

## Context

Every page drew its own layout under one top bar, boards lived at `/`
beside what a visitor sees, the card and chat panels covered the board and
vanished on back or refresh, and there was no way to jump or act from the
keyboard. Addresses also disagreed: a board was `/b/:id` but a team could be
`/w/:ws/t/:id`, sign-in lived at `/sign-in`, and the legal pages under
`/legal`. The redesign needs one place for each kind of thing before the
pages are rebuilt (stage 4).

## Decision

### Three kinds of address

| Kind       | Addresses                                                                                                                                                           | Needs a session |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| **Public** | `/`, `/auth`, `/terms`, `/privacy`, `/contact`, later `/blog` and `/blog/:slug`; also `/docs`, `/invite`, `/mcp/authorize`                                          | no              |
| **App**    | `/home`, `/home/:section`, `/w/:ws`, `/w/:ws/people\|tags\|settings`, `/w/:ws/b/:board`, `/w/:ws/p/:person`, `/w/:ws/t/:team`, later `/w/:ws/c/:channel`, `/search` | yes             |
| **Entry**  | `/b/:id`, `/t/:id`, `/p/:id`, `/u/:id`, `/s/:code`, `/open`                                                                                                         | yes             |

- **Every other address needs a session.** Signed out, a page load goes to
  `/auth?next=<address>` on the server; a session that dies while the app is
  open goes the same way from the page. After sign-in the person lands on
  `next`, which only ever accepts a path on this site.
- **`/auth` is for the signed out.** A signed-in visitor is sent on, to
  `next` or `/open`, on the server, after verifying the session, so a dead
  cookie cannot loop. One page is both sign-in and sign-up: the account is
  created on first sign-in.
- **The public pages link only to each other.** The landing page offers
  sign-in or "Open Orbit", the docs, and a footer of terms, privacy and
  contact. Nothing of the app is linked from it.
- **A thing in a workspace has one address, under the workspace.** The
  workspace in the address is the current workspace: the left pane follows it.
- **Entry addresses** name a thing without its workspace: a notification, a
  push, a chip, an email, an old link. They look it up (row security answers
  only for people who can see it) and replace themselves with the canonical
  address, keeping the query and hash. Not found says so. Old addresses
  (`/sign-in`, `/legal/*`, `/profile`, `/connection/:id`, `/w/:ws/members`)
  forward, on the server and in the app, so links already sent keep working.

### The frame

- **One frame for signed-in pages:** a top bar, a left pane and a middle
  always, a right panel only when something is opened. The frame sits above
  the router outlet and does not remount while you move. Public pages have
  no panes.
- **The top bar is the same on every page** and only says where you are: back
  and forward, the trail (workspace, then the page; on a phone only the last
  part), a link-copy button, search, and the bell. Nothing page-specific.
- **The left pane is navigation only:** anywhere you want to go, you go from
  there. **The right panel is data:** whatever you want to read in detail
  opens there, and it can be expanded to the full page.
- **The address decides the left pane:** your account under `/home`,
  otherwise the workspace of what is shown.
- **`/home` is the account level:** account, notifications, profile, security,
  agents, data and your workspaces. **`/w/:ws` is one workspace.** A person at
  `/w/:ws/p/:person` is where their per-workspace profile overrides their
  account one.
- **Channels** (`/w/:ws/c/:channel`) will open as a page and as the right
  panel; the channels RFC decides which is the default. The address already
  has room for both.

### What the address holds, and shared links

- **The address holds the page and what is open in the panel:** `card`, `chat`,
  `settings`, and `on` when the panel's board is not the page in the middle.
  So back, refresh and a link all land in the same place.
- **A shared link is `/s/:code`.** The code is the address squeezed into about
  50 characters: words and UUIDs in a compact binary form, base64url, no table
  and nothing stored. The workspace is dropped (the entry address finds it).
  Visit-only parameters (`next`, `sent`, `error`) never travel. Opening it
  goes through the same sign-in and access checks as the long address; it can
  only ever stand for a signed-in page of this site. The top bar's button and
  a palette command copy it. If codes must be shorter than UUIDs allow, a
  stored alias table is the next step (it needs a migration and its own ADR).

### Memory

- **Four kinds of memory.** The address holds the page and what is open in
  the right panel. The history step holds the scroll of each area, in session
  storage. The device holds recent places (a stack of 20), the last page,
  pane state and the shortcut switch (drafts join them with the card page).
  The account holds preferences.
- **Orbit opens where you left it.** `/open` is the installed app's start
  address, the landing page's "Open Orbit" and the default after sign-in. It
  goes to the last page you were on, on this device, else `/home`, and
  replaces itself. The last page is kept in the user-scoped cache, which
  sign-out purges.
- **History:** opening a page or a panel adds a step; scrolling updates it.
  Closing the panel goes back when the step before is the same view without
  it. The in-app back arrow never leaves Orbit. Only the navigation module
  touches the History API.
- **The right panel keeps its place across boards.** A panel from another
  board loads its own board-scoped data, shared by reference count on the
  one socket.

### Commands and phones

- **One registry of commands** feeds the palette (`⌘K`) and the shortcuts.
  Single keys never fire while typing and can be turned off (WCAG 2.1.4).
- **Phones** get a narrow side rail that opens the left pane (O8).
- **Card tabs** are Details, Comments, Activity (O9), built with the card
  page in stage 4.

## Consequences

- Bookmarks, emails and push messages with old addresses still land, through
  the entry addresses and the forwarding table.
- A page that knows its workspace links to the canonical address and skips the
  lookup; one that does not links to the entry address.
- A new page declares its scroll areas and never touches history.
- The frame is a separate chunk, so public pages do not pay for it.
- The shortcut switch is per device until account preferences are stored.
- The installed app's manifest starts at `/open`. Copies installed with an
  older start address reach it through the landing page.
