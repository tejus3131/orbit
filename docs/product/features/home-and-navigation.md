# Feature: Home and navigation

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2027-01-01 · **Last verified:** 2027-01-01 · **Describes:** current · **Cards:** none
**Purpose:** Where things are: the top bar, the left pane, Home, the palette, and the menus of a right-click.

## What it does (user's words)

"Orbit opens on Home: all my workspaces, what needs me, my cards and my messages. My
picture is always at the top right. Inside a workspace its boards, channels and people
are on the left. A right-click, or a long press on a message on my phone, shows what I can
do with it."

## Rules & limits

- **The top bar is the same on every page** and spans the window: the mark (which leads
  Home), back and forward at the left; search, the bell and your picture at the right
  ([ADR-0061](../../decisions/0061-one-top-bar-and-one-page-width.md)). Your picture
  opens your status, the theme, the account pages and sign-out.
- **Only a workspace has a left pane**
  ([ADR-0060](../../decisions/0060-only-a-workspace-has-a-left-pane.md)): its boards,
  channels and direct messages. Its name opens People, Tags, Settings, your other
  workspaces and **New workspace**. Home, the account and search have no pane.
- **Home** (`/home`) is the start of the installed app too (`/open`). A refresh or a link
  keeps its place. It shows workspaces as cards with a dot for news, what needs you, your
  cards, messages and boards of late, and three posts of the blog.
- **A workspace's page** (`/w/<id>`) has its boards and "Around you", the activity of
  people and agents, older as one scrolls.
- **One width and one kind of title** for every page but a board
  (`src/components/frame/Page.tsx`).
- **Right-click** (`src/components/ui/pointer-menu.ts`): a file or link under the pointer
  first, then the row it is in, such as a card, list or message, else the page. Groups such as
  "Move to" open beside their line. Text fields keep the browser's own menu, and so does
  `Shift` with a right-click. On touch a long press opens it on messages and comments.
- **A web link in a text** asks first, showing its whole address, and opens in a new tab.

## Data

None of its own. Whether the pane is open is kept on the device.

## Web surface

`src/components/frame/` (frame, bar, pane, palette), `src/routes/home/index.tsx`,
`src/components/home/`, `src/components/ui/PointerMenuHost.tsx`. The palette (`⌘K`) is in
[search](./search.md); `?` lists every shortcut.

## MCP surface

None. `show_panel` draws boards and cards in an AI app
([agent connections](./mcp-connections-and-permissions.md)).

## Network & failure behaviour

Offline Home shows what was saved on the device and says so. A part that cannot be read
offers to try again; the rest stays.

## Telemetry

`command_run` (`command`, `how`) and `menu_used` (`on`, `item`, `how`).

## Known gaps

- Going from one workspace to another takes two presses, or its name in the palette.
- On a phone the address of a page is copied from the palette, not from the top bar.

## Checks

`e2e/j14-navigation.spec.ts`, `e2e/calm-frame.spec.ts`, `e2e/pointer-menu.spec.ts`,
`e2e/around-you.spec.ts`
