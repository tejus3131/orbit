# ADR-0037: A list can finish the cards moved into it

**Status:** Accepted · **Date:** 2026-12-25 · **Implementation:** done (verified 2026-12-25)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-25

## Context

A board has two kinds of finished: a card in a "Done" list, and a resolved
card. People and agents moved cards to Done and left them there, open, still
counted as work. But resolving takes a card off the board, so making every
"Done" list do it would surprise people who use the list as a showcase or a
last check.

## Decision

- **It is a setting of the list, off by default:** `lists.resolves_cards`.
  Anyone who can edit the board sets it, from the list's menu or with
  `update_list`. The name of the list never matters.
- **Only arriving counts.** A card moved in from another list is resolved in
  the same write. Cards already there when the setting is turned on, cards
  created there and cards moved within the list stay open.
- **Everyone can see it.** The list's header carries a mark, `get_board` tells
  agents, and the move's answer says `resolved`. The web app says "Finished
  #12", with a way to reopen it.
- **Resolving stays its own permission.** An agent allowed to move cards but
  not to resolve them is refused, instead of resolving through the back door.

## Consequences (good, bad, and what this rules out)

- One step finishes a card, for people and agents.
- A card dragged there by mistake leaves the board. Reopening brings it back
  to that list, open, not to the list it came from.
- Rules out guessing from a list's name, and other automatic rules on lists
  until someone needs one.

## Verification (how we'll know it's implemented: test, metric, query)

`supabase/tests/58_list_layout.test.sql` and `e2e/list-layout.spec.ts`.
