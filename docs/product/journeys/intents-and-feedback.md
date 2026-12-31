# Intents and feedback

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code)  
**Review trigger:** any action is added, changed or removed  
**Purpose:** The log of every action: what the person means, what they see, what others see and who is told.

## How feedback works

| Level                              | Used when                                                    |
| ---------------------------------- | ------------------------------------------------------------ |
| **The screen** (the change itself) | almost always                                                |
| **A short line by the thing**      | someone else changed what you're looking at                  |
| **A toast**                        | you couldn't otherwise tell, you may want Undo, or it failed |
| **The bell**                       | it concerns you and you weren't looking                      |
| **A push**                         | the bell, while you're away                                  |

Every row that changes data also writes one history event
([entities](./entities.md)); preferences do not. The full loop is in
[Feel](./feel.md).

Nobody is told about their own action. No toast for other people's board
edits. An agent's action behaves the same and is marked agent.

**confirm** is one dialog, the same everywhere
([ADR-0047](../../decisions/0047-one-question-before-something-goes.md)). It
asks before something is deleted, removed, revoked, retired or discarded, and
before signing out. What one click puts back does not ask.

In the tables: **screen** means no message at all. **†** differs from
today.

## Cards

| Action                          | You mean                  | You see             | Others looking see            | Bell                             | Undo         |
| ------------------------------- | ------------------------- | ------------------- | ----------------------------- | -------------------------------- | ------------ |
| Add                             | remember this             | screen              | card appears                  | nobody                           | finish it    |
| Rename, describe, priority, tag | make it clearer           | screen              | updates, "edited by" †        | mentioned people only            | edit again   |
| Assign                          | this is yours             | screen              | face appears                  | the person                       | unassign     |
| Unassign                        | no longer yours           | screen              | face goes                     | the person †                     | assign       |
| Move to another list            | it's at a new stage       | screen              | glides, "moved by" †          | nobody                           | move back    |
| Reorder                         | this matters more or less | screen              | glides                        | nobody                           | drag back    |
| Finish                          | done, off the board       | "Finished · Undo" † | leaves; open panels say who † | assignees and creator, quietly † | Undo, Reopen |
| Reopen                          | not done after all        | screen              | returns                       | assignees and creator, quietly † | finish       |

## Lists and boards

| Action                    | You mean                   | You see                  | Others looking see                                | Bell                      | Undo           |
| ------------------------- | -------------------------- | ------------------------ | ------------------------------------------------- | ------------------------- | -------------- |
| Add or rename a list      | shape the work             | screen                   | updates                                           | nobody                    | rename, delete |
| Delete an empty list      | we don't need this stage   | confirm, then screen     | disappears                                        | nobody                    | none           |
| Create a board            | a new stream of work       | it opens                 | appears in their left pane                        | nobody                    | retire         |
| Rename, describe a board  | clearer                    | screen                   | updates                                           | nobody                    | edit again     |
| Give or change access     | let them in, or limit them | the row changes          | theirs flips between edit and view, with a line † | the person                | change back    |
| Remove access             | keep them out              | confirm                  | F5                                                | the person                | give again     |
| Let editors share         | trust the editors          | switch                   | switch changes                                    | nobody                    | switch off     |
| Collapse or expand a list | I don't need this now      | a narrow strip           | nothing                                           | nobody                    | expand         |
| Retire                    | this is over               | confirm: nothing is lost | read only; leaves their pane                      | nobody                    | revive         |
| Ask for access            | let me in                  | "Asked"                  |                                                   | owners and admins         | none           |
| Grant or deny             | answer them                | item shows the answer    | other admins' item settles                        | the asker, and the person | change access  |

## Talking

| Action                    | You mean         | You see                            | Others looking see             | Bell                                          | Undo                    |
| ------------------------- | ---------------- | ---------------------------------- | ------------------------------ | --------------------------------------------- | ----------------------- |
| Comment                   | about this task  | it appears                         | it appears                     | followers †; mentioned people                 | delete                  |
| Chat message              | about this board | it appears                         | it appears                     | mentioned people; others if set to Everything | delete                  |
| Edit a message            | fix what I said  | "edited"                           | updates                        | newly mentioned only                          | edit again              |
| Delete a message          | take it back     | confirm                            | "Deleted by …"                 | nobody                                        | none                    |
| Mention                   | look at this     | warns first if they can't see it † | a chip                         | the person                                    | edit (the notice stays) |
| Reference a card or board | related          | a link                             | a line in its activity or chat | nobody                                        | edit                    |

"Followers" are a card's creator and assignees.

## Notifications

| Action        | You mean             | You see                         | Bell        | Undo              |
| ------------- | -------------------- | ------------------------------- | ----------- | ----------------- |
| Expand †      | what is this?        | context in place                | marked read | mark unread †     |
| Go to it      | take me there        | the exact spot, with a way back |             | back              |
| Dismiss       | not now              | item leaves Unread              |             | find it under All |
| Mark all read | I'm caught up        | number clears                   |             | none              |
| Set how loud  | less or more of this | the choice                      |             | change it         |

## Moving around and finding

| Action             | You mean                | You see                              | Undo        |
| ------------------ | ----------------------- | ------------------------------------ | ----------- |
| Back †             | where I just was        | the same board, card, tab and scroll | forward     |
| Close panel        | I'm done looking        | the middle                           | back        |
| Expand, shrink     | focus, or see around it | the card fills, or sits beside       | same button |
| Jump (`⌘K`)        | take me there           | the thing                            | back        |
| See all results    | let me dig              | a lasting list beside the work       | close, back |
| Filter             | only this               | fewer cards, chips with Clear        | Clear       |
| Switch workspace   | the other team          | it, as I left it                     | back        |
| Copy link          | point someone here      | "Link copied"                        |             |
| Turn shortcuts off | stop surprises          | the switch                           | switch on   |

## Files and planning (planned)

| Action                  | You mean                 | You see                | Others see           | Bell                    | Undo                   |
| ----------------------- | ------------------------ | ---------------------- | -------------------- | ----------------------- | ---------------------- |
| Attach, remove a file   | show it, or take it back | progress, then preview | it appears or goes   | mentioned people        | remove; restore        |
| Link cards              | this depends on that     | the relation           | it appears           | nobody until unblocked  | unlink                 |
| Set due or estimate     | when, how big            | screen                 | updates              | assignees if due moves  | edit                   |
| Start a sprint          | we begin                 | confirm with counts    | sprint is active     | people with cards in it | cancel the sprint      |
| Complete a sprint       | we're done               | summary and choices    | report               | people with cards in it | none                   |
| Tick a checklist step   | that bit is done         | tick, count            | updates              | nobody                  | untick                 |
| Delete to trash         | remove it                | "Deleted · Undo"       | it leaves            | owners for a board      | restore for seven days |
| Create a webhook or key | let a tool in            | the secret, once       | admins see it listed | owners                  | revoke                 |

## People and workspace

| Action                      | You mean                 | You see                        | Others see           | Bell                 | Undo                   |
| --------------------------- | ------------------------ | ------------------------------ | -------------------- | -------------------- | ---------------------- |
| Invite                      | join us                  | "Invite sent"                  | pending row          | the invitee          | revoke                 |
| Resend, revoke              | try again, or never mind | row updates; revoke: confirm   | row updates          | on resend            | invite again           |
| Join                        | I'm in                   | the workspace                  | member appears       | the inviter †        | leave                  |
| Decline                     | no thanks                | item shows "Declined"          | still pending        | the inviter †        | open the link again    |
| Change a role               | more or less control     | row updates                    | theirs updates       | the person           | change back            |
| Leave                       | I'm done here            | confirm: what stays and goes † | marked former member | owners †             | invite again           |
| Remove someone              | their membership ends    | confirm: what stays and goes † | marked former member | the removed person † | invite again           |
| Transfer ownership          | they run it now          | confirm                        | roles update         | the new owner        | they give it back      |
| Ask to remove my name       | forget who I was         | "Deleted user"                 | the same             | nobody               | none                   |
| Team add or remove          | group them               | row updates; remove: confirm   | row updates          | the person           | reverse                |
| Rename, rules, colour       | set the workspace        | screen                         | updates              | nobody               | change back            |
| Delete the workspace        | close it                 | checklist, type the name †     | gone                 | nobody               | none                   |
| Create, rename, merge a tag | shared words             | screen; merge: confirm         | chips update         | nobody               | rename; merge has none |

## You and agents

| Action                       | You mean                   | You see                       | Others see                     | Undo            |
| ---------------------------- | -------------------------- | ----------------------------- | ------------------------------ | --------------- |
| Set status or do not disturb | here's my state            | by your face                  | by your name                   | clear           |
| Theme, colour                | how I like it              | screen                        | nothing                        | change          |
| Turn push on                 | reach me                   | "On for this device"          | nothing                        | turn off        |
| Sign out                     | done on this device        | confirm, then home            | nothing                        | sign in         |
| Sign out everywhere          | secure my account          | confirm                       | nothing                        | sign in         |
| Export, delete account       | take my data, or leave     | file, or confirm and goodbye  | boards stay with the workspace | none for delete |
| Connect an agent             | let it help, within limits | what it may do                | agent-marked actions           | revoke          |
| Change or revoke an agent    | rein it in                 | list updates; revoke: confirm | nothing                        | connect again   |
