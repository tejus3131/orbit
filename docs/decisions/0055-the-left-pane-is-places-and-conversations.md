# ADR-0055: The left pane is workspaces on top, and boards, channels and people below

**Status:** Superseded by [ADR-0060](./0060-only-a-workspace-has-a-left-pane.md) · **Date:** 2027-01-01 · **Implementation:** implemented (`src/components/frame/LeftPane.tsx`, `WorkspaceSquares.tsx`, `RecentBoards.tsx`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

## Context

The left pane of [ADR-0036](./0036-navigation-and-app-frame.md) listed
everything: a workspace menu, an overview, boards, People, Tags, Settings and
you. Channels and direct messages
([ADR-0054](./0054-private-talk-is-closed-in-one-place.md)) would have made it
longer still, and a menu hides in which workspace somebody wrote to you.

## Decision

- **On top, a row of squares:** Home, one for each workspace, and "+" for a new
  one. A dot on a square says that something in it is unread. There is no
  workspace menu.
- **In a workspace, three lists and nothing else:** Boards, Channels, Direct
  messages, each with its "+". People, tags and settings are behind the gear
  beside the workspace's name. The square itself opens the workspace's page.
- **At Home:** the direct messages of every workspace, each with the name of
  its workspace, then boards you used lately. Invites show while there are any.
- **Account pages are under your name** at the bottom. They are listed in the
  pane only while you are in one of them.
- **Home's page** is what needs you, then your cards. Workspaces and recent
  boards are in the pane, so the page does not repeat them.

Everything else ADR-0036 says about the frame stands.

## Consequences (good, bad, and what this rules out)

- Good: where somebody wrote to you is visible from everywhere.
- Good: the pane grows with your work, not with the number of features.
- People, Tags and Settings are one click further away. The palette still opens
  them by name.
- With many workspaces the squares wrap onto more rows.

## Verification

- `e2e/calm-frame.spec.ts`, `e2e/j18-progress.spec.ts`,
  `e2e/conversations.spec.ts`; `e2e/j8-landmarks.spec.ts` and
  `e2e/j11-a11y-axe.spec.ts` for keyboards and screen readers.
