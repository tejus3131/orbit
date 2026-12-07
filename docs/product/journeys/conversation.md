# Talking and access

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** comments, chat, mentions, attachments or access rules change  
**Purpose:** Walk comments, chat, mentions, links, files and what happens when someone cannot see something.

Marks: **(new)** needs something Orbit does not have today.

### T1 · Comment on a card

**Wants:** to say something about **this task**. Card → Comments, type,
`⌘↵`. It appears at once. Viewers can comment. Edit shows "edited"; delete
asks once and leaves "Deleted by …".

| If                           | Then                                           |
| ---------------------------- | ---------------------------------------------- |
| it fails                     | stays in place, "Not sent · Retry · Discard"   |
| one arrives while you read   | it appears; if scrolled up, "1 new ↓", no jump |
| the card is open on Comments | no toast or push; counts as read               |
| you leave with text typed    | kept for that card, marked "Draft"             |
| older than the latest 30     | load more when scrolling up **(new)**          |

### T2 · Chat about a board

**Wants:** to talk about the work, not one task. **Chat** opens the panel; a
dot marks unread, the same on every device (today). It opens at the first
unread with a "New" line. Posting needs edit access; viewers read. Older
messages load on scroll **(new**; today only the latest 100**)**.

### T3 · Mention someone or something

| Typed               | Means                    | Result                                              |
| ------------------- | ------------------------ | --------------------------------------------------- |
| `@` a person        | "I need you to see this" | they are told                                       |
| `@` a team, all     | "all of you"             | each is told; "This tells 12 people" before sending |
| `#` a card or board | "this relates"           | a link there, and a line in its activity or chat    |
| `#` a tag           | "about that topic"       | listed on the tag's history                         |
| a pasted Orbit link | "this thing"             | becomes the same chip (#202)                        |

Chips look the same while typing, editing and reading (#173, #264). A chip
you may not see is locked and reveals no name. Hover or hold shows a small
preview; click goes there and back returns.

### T4 · Mention or assign someone who can't see it

**Wants:** to include them. Say so **before sending**, under the box.

| You may share | Then                                                       |
| ------------- | ---------------------------------------------------------- |
| yes           | **Give edit · Give view · Send without** (view is **new**) |
| no            | **Ask an admin · Send without**                            |

Today this appears after sending.

### T5 · Open something you can't see

**Wants:** the thing they were sent. "You don't have access", **Ask for
access**, then "Asked. You'll hear in the bell." Never confirm to someone
outside the workspace that it exists. Owners and admins get a bell item;
the first answer settles it for everyone.

### T6 · Attach a file **(new, #201)**

**Wants:** to show, not describe. Paste, drag or the clip button in a
description, comment or chat.

| Moment              | Then                                                        |
| ------------------- | ----------------------------------------------------------- |
| uploading           | a chip with progress and Cancel; you can keep typing        |
| done                | image, video, audio or PDF shows inline; others download    |
| click               | full screen viewer; `←` `→` through the card's files; `Esc` |
| too big, quota full | say the limit and the size, before uploading                |
| offline             | disabled, with why                                          |
| no access to board  | the file cannot be fetched, even with its address           |

### T7 · Share a link **(new, #202)**

Pasted addresses become a chip with title. Hover shows a preview. Outside
links open a new tab.

### T8 · Copy a link to anything

**Wants:** to point someone at it from outside. "Copy link" on a card,
comment, message, board, tag and search. "Link copied". The link lands on
the exact spot.
