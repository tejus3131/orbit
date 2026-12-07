# Talking and access

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code)  
**Review trigger:** comments, chat, mentions or access rules change  
**Purpose:** Walk comments, chat, mentions and what happens when someone cannot see something.

### T1 · Comment on a card

**Wants:** to say something about **this task**. Card → Comments, type,
enter. It appears at once. Viewers can comment too. Edit shows "edited";
delete asks once and leaves "Deleted by …".

| If                               | Then                                                  |
| -------------------------------- | ----------------------------------------------------- |
| it fails                         | it stays in place marked "Not sent · Retry"           |
| a comment arrives while you read | it appears; if you've scrolled up, "1 new ↓", no jump |
| the card is open on Comments     | no toast or push; it counts as read                   |

### T2 · Chat about a board

**Wants:** to talk about the work in general, not one task. **Chat** on
the board opens the panel. A dot marks unread. Same behaviour as
comments. Posting needs edit access.

### T3 · Mention someone or something

**Wants:** to get a person's attention, or point at a thing.

| Typed               | Means                      | Result                                                          |
| ------------------- | -------------------------- | --------------------------------------------------------------- |
| a person            | "I need you to see this"   | they are told                                                   |
| a team, or everyone | "all of you"               | each is told; say how many before sending to everyone **(new)** |
| a card or board     | "this relates"             | a link there, and a line in its activity or chat                |
| a tag               | "this is about that topic" | listed on the tag's page                                        |

A mention opens exactly where it was written (see
[Where things live](./screens.md)).

### T4 · Mention someone who can't see it

**Wants:** to include them. Say so **before sending**, under the box:
"Asha can't see this board." Today this appears after sending.

| You may share | Then                                                            |
| ------------- | --------------------------------------------------------------- |
| yes           | **Give edit · Give view · Send without** (view is **new** here) |
| no            | **Ask an admin · Send without**                                 |

The same applies to assigning someone to a card; today they are assigned
and told about a card they can't open.

### T5 · Open something you can't see

**Wants:** the thing they were sent. "You don't have access" with **Ask
for access**, then "Asked. You'll hear in the bell." Never confirm
whether it exists to someone outside the workspace. An owner or admin
gets a bell item (K3); the first to answer settles it for everyone.
