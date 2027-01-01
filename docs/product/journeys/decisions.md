# Decisions and what we turned down

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** a decision here is made, changed or reversed  
**Purpose:** Record why the redesign works the way it does, so a rejected idea is not proposed again without new evidence.

Add a row when something is decided. To reverse one, add a new row that
says what changed. Architecture decisions also get an ADR when built.

## Decided by the maintainer

| #   | Decision                                                                                                                                           | Why                                                       | Turned down                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------- |
| M1  | Simple, calm, obvious; journeys before screens                                                                                                     | UX first                                                  | six visual directions: "not good UX"                                |
| M2  | Three panes; the right panel never blocks the work                                                                                                 | context stays                                             | drawer over a dimmed board (today)                                  |
| M3  | One colour per workspace, butter default; owner sets it, members may override                                                                      | identity without clashing                                 | tinted-everything and fixed warm grays                              |
| M4  | Surfaces near white or black; selection grey; accent only with meaning                                                                             | calm, every colour fits                                   | colour-filled selection                                             |
| M5  | A notification expands where it is                                                                                                                 | never lose the open card                                  | opening the target or swapping the panel on click                   |
| M6  | Back restores app state, not just the page                                                                                                         | people think in places                                    | page-only history                                                   |
| M7  | Lists collapse, per person per workspace                                                                                                           | not everyone needs every stage                            | a board-wide setting                                                |
| M8  | A Home page after signing in, **Needs you** first                                                                                                  | opening straight on a board is disorienting               | open on last board (the earlier proposal); feed first; boards first |
| M9  | The bell is what's for you; Home adds context                                                                                                      | one read state, no second inbox                           | fully separate; Home replacing the bell                             |
| M10 | A fresh open shows Home; refresh restores                                                                                                          | both intents served                                       | always resume; resume if away under 30 minutes                      |
| M11 | `⌘K` palette for everything; **See all results** pins them                                                                                         | quick jumps stay quick, digging has a list                | palette only; search panel only                                     |
| M12 | A card or chat expands over the middle                                                                                                             | focus without losing the menu                             | whole window; resize only                                           |
| M13 | Single-key shortcuts, with an off switch                                                                                                           | speed, accessibly                                         | modifier-only; no switch                                            |
| M14 | Every entity has a history; roles, invites, access and settings are seen by admins and the person                                                  | a time capsule without oversharing                        | everyone sees all; admins only                                      |
| M15 | A profile per workspace (#340)                                                                                                                     | history survives people                                   | names tied to the account                                           |
| M16 | A deleted account's name, photo and words stay, marked Deactivated; removal on request                                                             | the workspace's record stays whole                        | deleting words (today); initials only; consent as the legal basis   |
| M17 | Rejoining returns the same profile, not old access                                                                                                 | continuity without surprise access                        | fresh profile; restoring access                                     |
| M18 | Offline is read only (ADR-0026)                                                                                                                    | already decided                                           | offline editing                                                     |
| M19 | A workspace profile is a team of one; people and groups share `teams`                                                                              | one thing to mention, grant, assign and notify            | a separate profile table                                            |
| M20 | Every conversation is a channel with messages                                                                                                      | one model for card chat, board chat, DMs and channels     | separate comment and chat tables                                    |
| M21 | The account keeps a default name and photo                                                                                                         | no re-entry in each workspace                             | nothing visible on the account                                      |
| M22 | Cards can be assigned to group teams                                                                                                               | follows from one team table                               | people only                                                         |
| M23 | DMs are people only, read only with one person left, history kept                                                                                  | private talk stays private and nothing is lost            | group teams inside DMs; deleting on leave                           |
| M24 | Breaking database changes are fine now                                                                                                             | now is the cheapest time                                  | compatibility layers                                                |
| M25 | Deleting an account has a 30-day grace period; after it, the same email starts fresh                                                               | no kept address, and a reused work email gets nothing old | reconnecting by email                                               |
| M26 | Owners and admins cannot read private channels or DMs, exports included                                                                            | private talk stays private                                | owner export                                                        |
| M27 | Agents need a separate permission for DMs, off by default                                                                                          | least access                                              | DMs with the chat permission                                        |
| M28 | The next production release waits for P0 to P9, done and verified                                                                                  | ship the redesign as one product                          | releasing in parts                                                  |
| M29 | Icons are Phosphor duotone; elevation and motion follow Material 3                                                                                 | friendly and calm                                         | outline or plain filled icons; no motion on menus                   |
| M30 | Signed-in pages share one frame and width; only a workspace has a left pane (ADR-0060)                                                             | one place for each thing                                  | a layout per page                                                   |
| M31 | `/` is the landing page for everyone; the app is at `/home`                                                                                        | one address for visitors, one for work                    | `/` for both; `/dashboard`                                          |
| M32 | `/home` is across workspaces; `/w/:ws` is what is happening in one, with the feed                                                                  | two different questions                                   | one Home per workspace                                              |
| M33 | Sign-in is `/auth` (signed-out only); terms and privacy are `/terms` and `/privacy`; every other address needs a session and returns after sign-in | one short public set, everything else behind the door     | `/sign-in`, `/legal/*`                                              |
| M34 | A thing in a workspace has one address under it: `/w/:ws/b/:id`, `/p/:id`, `/t/:id`, later `/c/:id`; short forms resolve to it                     | the address always says where you are                     | `/b/:id` as canonical                                               |
| M35 | A shared link is `/s/:code`, the address squeezed into about 50 characters, nothing stored                                                         | short enough to paste anywhere, nothing to leak or expire | a link table (needs a migration; later, if codes must be shorter)   |
| M36 | Orbit opens on Home, on every device (ADR-0060)                                                                                                    | an overview first; the same on a phone and the web        | the last page you were on (until 1 Jan 2027)                        |

## Recommended, waiting for your word

| #   | Question                                    | Recommended               | Instead of                                |
| --- | ------------------------------------------- | ------------------------- | ----------------------------------------- |
| O1  | Does expanding a notification mark it read? | yes                       | only when opened                          |
| O2  | Reply from inside a notification?           | yes                       | go there to reply (my earlier answer)     |
| O3  | Tapping a push                              | Orbit, item expanded      | straight to the target                    |
| O4  | Does an invite link ask before joining?     | yes                       | join at once (today)                      |
| O5  | Tell creator and assignees on finish?       | yes, quietly              | nobody                                    |
| O6  | Sample cards on a new board?                | no; offer templates       | keep-or-discard samples (design findings) |
| O7  | Sounds                                      | Arrive, Done, Refused on  | all off by default (earlier RFC)          |
| O10 | Search syntax or filter chips (#175, #327)  | both, one state           | either alone                              |
| O12 | Members see each other's email              | yes, as today             | admins only                               |
| O13 | Webhooks and a public API (#210, #275)      | decide later, with an ADR | MCP stays the only surface                |
| O14 | Consent-based analytics (#348)              | decided: ADR-0038         | stay cookieless                           |

## Defaults taken, still changeable

| #   | Question         | Taken                            |
| --- | ---------------- | -------------------------------- |
| O8  | Phone navigation | button in the top bar (ADR-0048) |
| O9  | Card tabs        | Details, Comments, Activity      |

## Ruled out by research

| Idea                                    | Why not                                                        |
| --------------------------------------- | -------------------------------------------------------------- |
| Keep view state only in memory          | lost on refresh                                                |
| Save scroll as pixels                   | windowed and changing lists land in the wrong place            |
| Rely on the router's scroll restoration | it restores the page's own scroll, not boards, lists or panels |
| A history step for every panel and tab  | back becomes a treadmill                                       |
| One feed line per edit                  | people learn to ignore it                                      |
| Cursors flying over the board           | noise; drag presence already says what matters                 |
| Confetti and big celebrations           | wrong register for a work tool (design findings)               |
