# ADR-0060: Only a workspace has a left pane, and Orbit opens on Home

**Status:** Accepted; where you are, and the settings of a workspace, are changed by [ADR-0061](./0061-one-top-bar-and-one-page-width.md) · **Date:** 2027-01-01 · **Implementation:** implemented (`src/components/frame/LeftPane.tsx`, `WorkspaceMenu.tsx`, `src/routes/home/index.tsx`, `src/routes/open.tsx`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

Supersedes [ADR-0055](./0055-the-left-pane-is-places-and-conversations.md), and
the part of [ADR-0036](./0036-navigation-and-app-frame.md) that opens Orbit on
the last page.

## Context

The left pane carried two jobs: getting between workspaces, and getting around
in one. The row of squares on top showed initials without names, and at Home
and in the account the pane held lists that belong on the page. On a phone,
opening Orbit somewhere deep in a board gave no overview of what had happened.

## Decision

- **The left pane is for the workspace you are in.** On top its picture and
  name; below, Boards, Channels and Direct messages; you at the bottom.
- **The name opens a menu:** People, Tags and Settings of this workspace, a
  line, the other workspaces with picture and name, a line, New workspace. A
  dot says that another workspace has something for you. There is no gear.
- **Everything else has no left pane:** Home, the account, search, and the
  settings of a workspace, which say "Back to" its name. The account's parts
  stand as a row on top of each of them.
- **Home is a page of its own:** the workspaces as cards, each with its boards
  counted and a dot when something is new, and a card for a new one. Below
  them what needs you and your cards; beside that, the direct messages of every
  workspace, boards you used lately, and the blog. The links to the public pages
  are at its end.
- **The mark in the top bar leads Home from everywhere.** It is the same mark
  that turns while something is on its way
  ([ADR-0045](./0045-the-mark-shows-state.md)). Where there is no pane,
  your picture at the right end opens your menu.
- **Orbit opens on Home**, on every device. `/open` stays the start address of
  the installed app and only goes on to Home. A refresh, a restored tab, a link
  and an app that was only in the background keep their place.

## Consequences (good, bad, and what this rules out)

- Good: the pane always means "in here", and its names can be read.
- Good: settings and Home get the whole width.
- Going from one workspace to another takes two presses instead of one. The
  palette (`⌘K`) still does it by name.
- The page you were last on is no longer remembered. Recent boards, `G` `B` and
  the browser's history lead back to it.

## Verification

- `e2e/j14-navigation.spec.ts`, `e2e/calm-frame.spec.ts`,
  `e2e/hover-cards.spec.ts`; `e2e/j8-landmarks.spec.ts` and
  `e2e/j11-a11y-axe.spec.ts` for keyboards and screen readers.
