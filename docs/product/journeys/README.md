# User journeys

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code)  
**Review trigger:** a screen, action or notification is added, changed or removed  
**Purpose:** Review every way a person moves through Orbit, and what they mean by each action, before any screen is designed.

Journeys come first, screens second. Nothing here is built yet, and no
visual design is chosen. Card #165.

## Five rules

1. **Everything has one home.** A thing is always found in the same spot.
2. **One place says what happened.** The bell. There is no inbox, feed or
   queue beside it.
3. **Look before you leave.** A notification or search result shows enough
   to decide, without taking you off what you were doing.
4. **Land on the intent.** A link opens the part of the thing it was
   about, not just the thing.
5. **Quiet by default.** The change on screen is the confirmation. Words
   appear only when you would otherwise not know.

## Read in this order

| Page                                                 | Answers                                                   |
| ---------------------------------------------------- | --------------------------------------------------------- |
| [Where things live](./screens.md)                    | what is on each screen, the right panel, where links land |
| [Arriving](./arriving.md)                            | visitor, sign-up, invites, first run, coming back         |
| [Boards, lists, cards](./work.md)                    | the daily work                                            |
| [Talking and access](./conversation.md)              | comments, chat, mentions, who can see                     |
| [Notifications and search](./finding-and-knowing.md) | knowing what happened and finding things                  |
| [People and settings](./people-and-settings.md)      | members, teams, tags, you, agents                         |
| [When things go wrong](./trouble.md)                 | offline, failures, clashes, lost access                   |
| [Intents and feedback](./intents-and-feedback.md)    | every action: what you mean, what everyone sees           |

## Every journey

| ID  | Journey                           | ID  | Journey                          |
| --- | --------------------------------- | --- | -------------------------------- |
| A1  | First visit                       | W5  | Move a card                      |
| A2  | Privacy, terms, contact           | W6  | Finish a card, bring it back     |
| A3  | Docs and blog                     | W7  | Manage lists                     |
| A4  | A broken or private link          | W8  | Manage a board                   |
| B1  | Sign up                           | T1  | Comment on a card                |
| B2  | Sign in                           | T2  | Chat about a board               |
| B3  | A link while signed out           | T3  | Mention someone or something     |
| C1  | Open an invite link               | T4  | Mention someone who can't see it |
| C2  | Sign up with an invite waiting    | T5  | Open something you can't see     |
| C3  | Invited while already using Orbit | K1  | A notification arrives           |
| C4  | The invite can't be used          | K2  | Catch up in the bell             |
| D1  | Brand new, no workspace           | K3  | Act from a notification          |
| D2  | New workspace, no board           | K4  | A push on your device            |
| D3  | Newly joined member               | K5  | Make it quieter                  |
| E1  | Come back                         | K6  | Search                           |
| E2  | Switch workspace                  | P1  | Invite and manage people         |
| W1  | Read a board                      | P2  | Teams                            |
| W2  | Create a board                    | P3  | Tags                             |
| W3  | Add a card                        | P4  | Workspace settings               |
| W4  | Open and edit a card              | P5  | Your profile and status          |
| W9  | Collapse a list                   | P6  | Connect an agent                 |
| N1  | Back to where you were            |     |                                  |

Failure journeys are F1–F9 in [When things go wrong](./trouble.md).

## Decisions for you

Each has a recommendation, already written into the journeys. Say which
to change.

| #   | Question                                                                    | Recommended                           |
| --- | --------------------------------------------------------------------------- | ------------------------------------- |
| 1   | Does Orbit open on your last board, with no separate dashboard?             | Yes                                   |
| 2   | Does expanding a notification mark it read?                                 | Yes                                   |
| 3   | Can you reply from inside an expanded notification?                         | Not at first                          |
| 4   | Tapping a device push: open the target, or the app with that item expanded? | Expanded                              |
| 5   | Does an invite link ask before joining (today it joins at once)?            | Ask                                   |
| 6   | Do assignees and the creator hear when a card is finished?                  | Yes, quietly                          |
| 7   | Does a new board start with sample cards?                                   | No, an empty first card ready to type |
| 8   | Do we need a blog at launch (there is none today)?                          | Not for launch                        |

## Keeping this true

A pull request that adds or changes a screen, action or notification
updates the matching journey and its row in
[Intents and feedback](./intents-and-feedback.md). A new action with no
row there is not ready to build.
