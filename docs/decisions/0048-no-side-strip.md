# ADR-0048: Nothing stays at the side when the left pane is closed

**Status:** Accepted · **Date:** 2026-12-31 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-31

## Context (forces at play, constraints)

ADR-0036 (O8) gave phones a narrow strip at the side that opens the left pane. The
same strip showed on a computer with the pane closed. It took 56 pixels of the
full height, about a seventh of a phone, for one button.

The trail in the top bar also ended in the kind of the thing: "Acme / People /
Team". That does not say which team, and teams are not listed under Members.

## Decision

- **The button that opens the left pane is the first one in the top bar**, at every
  width, and only while the pane is not beside the page. The strip is gone.
- **The trail ends in the name of the thing**: "Acme / Teams / @design", "Acme /
  People / Ada", "Home / Agents / My laptop". A team leads to the Teams tab, and so
  does the back arrow. Until the name is known the trail ends at the list, as a link.
- **The browser tab has the same name.**

Replaces the point about phones in ADR-0036. Not chosen: a tab bar at the bottom,
which takes height from every page for places the left pane already has.

## Consequences (good, bad, and what this rules out)

- Good: pages use the whole width of a phone.
- A page about one thing tells the frame its name with `namePage`
  (`src/lib/nav/page-name.ts`). A new page of that kind has to do the same.
