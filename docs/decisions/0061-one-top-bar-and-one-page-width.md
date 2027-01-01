# ADR-0061: One top bar and one page width, so nothing jumps

**Status:** Accepted; back and forward left the bar with [ADR-0065](./0065-one-bar-names-the-page.md) · **Date:** 2027-01-01 · **Implementation:** implemented (`src/components/frame/Frame.tsx`, `TopBar.tsx`, `Page.tsx`, `src/components/profile/Section.tsx`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

Changes two points of [ADR-0060](./0060-only-a-workspace-has-a-left-pane.md):
where you are found, and that the settings of a workspace have no left pane.

## Context

With a left pane on some pages and not on others, your picture stood at the
bottom left on one page and at the top right on the next. The top bar began
beside the pane or at the window's edge. Pages had four different widths, so the
title moved with every step. The account had no way back that could be seen, and
the settings of a workspace did not look like its people and its tags.

## Decision

- **The top bar spans the whole window, above the left pane.** The mark, back
  and forward at the left; search, the bell and your picture at the right. They
  stand in the same place on every page. Back is there even when nothing is
  behind you; it only rests.
- **You are at the right end of the top bar,** nowhere else. Your menu begins
  with Home.
- **The button for the left pane is in the top bar** and both opens and closes
  it. On a phone the pane opens under the bar.
- **The settings of a workspace have the left pane,** as its people and tags do.
- **Every page has one width and one kind of title.** A page does not choose.
- **A section of settings** has its title and meaning at the left and its
  controls at the right; under each other on a narrow window.
- **The account says "Back to Home"** above its title, and its parts are tabs
  under it.

## Consequences (good, bad, and what this rules out)

- Good: what you reach for without looking is always where it was.
- Good: a new page cannot differ, since there is nothing to choose.
- On a phone the address of a page is no longer copied from the top bar; the
  palette has the action.
- A page that needs more width than the others, such as a board, is not a
  `Page`.

## Verification

- `e2e/j14-navigation.spec.ts` measures the bar and the titles on nine pages at
  two widths; `e2e/calm-frame.spec.ts` for the phone.
