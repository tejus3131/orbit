# Redesign: start here

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** a journey page is added or a decision changes  
**Purpose:** Know in five minutes what the redesign proposes, what to read closely and what still needs your answer.

Card #165. Nothing here is built.

## In short

| Area       | Proposal                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------ |
| Landing    | **Home**: Continue, Needs you, your cards, boards, a feed of cards you can act on                |
| Layout     | left = places, top = where you are, middle = work, right = look beside it; cards and chat expand |
| Navigation | back and refresh restore the board, card, tab, filter and scroll                                 |
| Finding    | `⌘K` does everything; "See all results" pins a list beside the work                              |
| Knowing    | the bell is what's for you; items expand and act in place                                        |
| History    | every entity has a timeline; the workspace is a time capsule                                     |
| People     | a profile per workspace; words and names stay after leaving                                      |
| Feel       | instant, quiet, undo over "are you sure", one spring for finishing                               |

## What to read

**Read closely** (these shape everything):

| Page                              | Look hardest at                                  |
| --------------------------------- | ------------------------------------------------ |
| [Decisions](./decisions.md)       | the open table, O1–O14                           |
| [Where things live](./screens.md) | the placement rule                               |
| [Navigation](./navigation.md)     | the combinations table                           |
| [Home](./home.md)                 | the feed                                         |
| [Leaving](./leaving.md)           | what stays after deletion, and the legal footing |
| [Entities](./entities.md)         | who sees which history                           |

**Skim** (check nothing is missing or wrong):

| Page                                                 | Journeys                         |
| ---------------------------------------------------- | -------------------------------- |
| [Arriving](./arriving.md)                            | sign in, invites, first run      |
| [Boards, lists, cards](./work.md)                    | daily work                       |
| [Talking and access](./conversation.md)              | comments, chat, mentions, files  |
| [Notifications and search](./finding-and-knowing.md) | bell, push, search               |
| [People and settings](./people-and-settings.md)      | members, teams, tags, you        |
| [Agents](./agents.md)                                | connect, watch, revoke, automate |
| [Commands](./commands.md)                            | palette and shortcuts            |
| [Feel](./feel.md)                                    | feedback, states, motion, sound  |
| [When things go wrong](./trouble.md)                 | F1–F20                           |

**Reference** (look things up):
[every action](./intents-and-feedback.md) ·
[coverage of pages and cards](./coverage.md) ·
[planned features](./planning.md) ·
[public site and email](./public.md) ·
[research](../../research/redesign-ux-patterns.md) ·
[RFC](../../rfcs/2026-12-ui-redesign-foundations.md)

## The loop every feature follows

Intent → immediate answer → a way back → what others see → who is told →
what history records → the likely next step → what happens if it fails.

## Found while checking the product

These matter whether or not the redesign goes ahead.

| Finding                                                                                               | Why it matters                    |
| ----------------------------------------------------------------------------------------------------- | --------------------------------- |
| The privacy page says deleting an account removes your boards, cards and chats; boards and cards stay | a public statement that is untrue |
| A workspace with any card can never be deleted, which can block account deletion (#342)               | a privacy obligation              |
| History exists only for board things                                                                  | no time capsule yet               |
| Nothing inside a board or panel keeps its scroll                                                      | back cannot feel right yet        |

## Biggest work underneath

Workspace profiles, workspace-wide history, a right panel with its own
data, and navigation memory. Sizes and order are in the
[RFC](../../rfcs/2026-12-ui-redesign-foundations.md).

## What happens next

1. You read, and answer or change anything.
2. We write the **implementation plan**: foundations first, then screens,
   each with its tests, flags and decision records.
3. Cards are made from the plan. Nothing is built before that.

## Keeping this true

A pull request that adds or changes a screen, action or notification
updates its journey, its row in [every action](./intents-and-feedback.md)
and [coverage](./coverage.md). A new choice gets a row in
[Decisions](./decisions.md), with what was turned down.
