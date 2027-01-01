# ADR-0065: One bar names the page

**Status:** Accepted · **Date:** 2027-01-01 · **Implementation:** implemented (`src/components/frame/TopBar.tsx`, `src/lib/nav/page-name.ts`, `src/components/conversations/ConversationTitle.tsx`, `src/components/board/route/BoardTitle.tsx`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

Changes one point of [ADR-0061](./0061-one-top-bar-and-one-page-width.md): back and
forward are no longer in the top bar.

## Context

A conversation had two bars, one above the other, with the same name in both and a bell in
each that meant something else. On a phone they took a sixth of the screen. A board said
its name twice too. Back and forward took the room of two buttons on every page, although
every browser has them.

## Decision

- **The top bar has the mark, the button for the left pane, where you are, search, the
  bell and you.** Nothing else.
- **A board and a conversation put their own title into it** (`titlePage`). A board's name
  is renamed there. A conversation's name opens its menu: what you are told about, its
  people, its name, leaving. It has no bar of its own. A board keeps one row of tools.
- **There is one bell.** What you are told about is in a menu, not behind a bell.
- **Every other page has its title in the page.** On a phone the bar then shows the way up.
- **On a phone the left pane follows the finger.**

## Consequences (good, bad, and what this rules out)

- Good: a name stands once, and a conversation has the whole page.
- Good: going anywhere in a workspace is one swipe and one press.
- The installed app on an iPhone has no back button. There is the swipe, the way up in the
  bar, and the phone's own gesture from the outermost edge.
- A page that fills the window has to call `titlePage`; a page to read does not.

## Verification

- `e2e/phone-app.spec.ts`, `e2e/conversations.spec.ts`, `e2e/j14-navigation.spec.ts`.
