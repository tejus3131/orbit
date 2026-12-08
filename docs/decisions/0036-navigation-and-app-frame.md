# ADR-0036: One app frame, and the address decides what it shows

**Status:** Accepted · **Date:** 2026-12-08 · **Card:** #166 · **Implementation:** partial (card tabs, expand, pinned results, glances and board keys arrive with the pages in stage 4)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target · **Last verified:** 2026-12-08

## Context

Every page drew its own layout under one top bar, boards lived at `/`
beside what a visitor sees, the card and chat panels covered the board and
vanished on back or refresh, and there was no way to jump or act from the
keyboard. The redesign needs one place for each kind of thing before the
pages are rebuilt (stage 4).

## Decision

- **One frame for signed-in pages:** a left pane and a middle always, a
  right panel only when something is opened. The frame sits above the
  router outlet and does not remount while you move. Public pages
  (`/`, `/docs`, `/legal`, `/contact`, `/sign-in`, `/invite`,
  `/mcp/authorize`) have no panes.
- **The address decides the left pane:** your account under `/home`,
  otherwise the workspace of what is shown, which also becomes the current
  workspace.
- **`/` is the landing page for everyone**; the app starts at `/home`.
  The installed app starts at `/home`, including copies installed with the
  old start address. `/sign-in` redirects signed-in visitors on the server.
- **Addresses:** `/home`, `/home/:section`, `/w/:ws`, `/w/:ws/people`,
  `/w/:ws/tags`, `/w/:ws/settings`, `/b/:board`, `/p/:person`, `/t/:team`.
  Old addresses forward, on the server and in the app, so links already
  sent keep working. One navigation module builds and forwards them.
- **Four kinds of memory.** The address holds the page and what is open in
  the right panel (`card`, `chat`, `settings`, and `on` for a panel from
  another board). The history step holds the scroll of each area, in
  session storage. The device holds recent places, pane state and the
  shortcut switch (drafts join them with the card page). The account holds preferences.
- **History:** opening a page or a panel adds a step; scrolling updates it.
  Closing the panel goes back when the step before is the same view without
  it. The in-app back arrow never leaves Orbit. Only the navigation module touches
  the History API.
- **The right panel keeps its place across boards.** A panel from another
  board loads its own board-scoped data, shared by reference count on the
  one socket.
- **One registry of commands** feeds the palette
  (`⌘K`) and the shortcuts. Single keys never fire while typing and can be
  turned off (WCAG 2.1.4).
- **Phones** get a narrow side rail that opens the left pane (O8).
- **Card tabs** are Details, Comments, Activity (O9), built with the card
  page in stage 4.

## Consequences

- Bookmarks, emails and push messages with old addresses still land.
- A new page declares its scroll areas and never touches history.
- The frame is a separate chunk, so public pages do not pay for it.
- The shortcut switch is per device until account preferences are stored.
