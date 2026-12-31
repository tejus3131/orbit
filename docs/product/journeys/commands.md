# Commands and shortcuts

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** any action is added, renamed or removed  
**Purpose:** List every action a person can run from the keyboard or the palette, and how they learn it exists.

Everything here is **new** unless marked. Today the palette finds boards,
cards, people, teams, tags and actions ([Search](../features/search.md));
steps that ask a second question and channels do not exist yet.

## One door: `⌘K`

The top bar shows a box, "Search or jump… `⌘K`" (`Ctrl K` on Windows and
Linux). On phones it is an icon.

| Stage | What happens                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------ |
| open  | recent cards and boards, then actions for what is on screen                                                  |
| type  | one list in labelled groups: **Go to · Boards · People · Teams · Cards · Tags · Do** (`>` `@` `#` narrow it) |
| `#12` | that card first                                                                                              |
| `↵`   | go or do, and the palette closes                                                                             |
| `⌘↵`  | **See all results**: pins them in the right panel with filters                                               |
| `Esc` | closes; the screen is untouched                                                                              |

**Anything you can do by clicking, you can do here.** A command that needs
more asks the next question inside the palette ("Move #12 to…"). One that
destroys something opens its usual confirmation. A command you may not run
is not listed; one blocked by being offline is listed, disabled, with why.

## Every command

| Group         | Commands                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| Go to         | Home, any board, card, person, team, tag, People, Tags, notifications, settings, You, agents, docs         |
| Create        | card (pick board and list), board, list, tag, team, invite, workspace                                      |
| This card     | rename, describe, move, assign, unassign, priority, tag, finish, reopen, copy link, expand, follow or mute |
| This board    | filter, chat, share, rename, describe, collapse or expand lists, finished cards, retire, how loud          |
| Notifications | mark all read, show unread, do not disturb                                                                 |
| You           | set or clear status, light or dark, workspace colour, sounds, shortcuts on or off, push, passkey, sign out |
| Workspace     | switch, rename, default colour, board-creation rule, allowed domains, retired boards                       |
| Help          | shortcuts, what's new, contact, report a problem                                                           |

## Shortcuts

| Anywhere            | Keys             |     | On a board or list   | Keys              |
| ------------------- | ---------------- | --- | -------------------- | ----------------- |
| palette             | `⌘K`             |     | next, previous       | `J` `K`, arrows   |
| search results      | `/`              |     | open                 | `↵`               |
| all shortcuts       | `?`              |     | new card             | `C`               |
| Home                | `G` `H`          |     | move to another list | `M`               |
| a board             | `G` `B`          |     | assign               | `A`               |
| People, Tags        | `G` `P`, `G` `T` |     | tag                  | `T`               |
| notifications       | `G` `N`          |     | priority             | `P`               |
| left pane           | `[`              |     | finish               | `E`               |
| right panel         | `]`              |     | expand               | `F`               |
| close the top thing | `Esc`            |     | assign to me         | `I`               |
| undo the last toast | `⌘Z`             |     | send or save         | `⌘↵`, `↵` in chat |

Back and forward are the browser's own keys; Orbit does not take them over.

**Rules**

- Single keys never fire while you are typing.
- **You → Shortcuts** turns single keys off. Accessibility rules (WCAG
  2.1.4) require that.
- Orbit never takes a browser or system shortcut; `⌘Z` undoes a toast only
  outside text fields.

## Right-click

**Today:** a right-click anywhere in the app opens Orbit's own menu
(`src/components/ui/pointer-menu.ts`, `src/components/frame/page-menu.ts`).

| On                      | It offers                                                             |
| ----------------------- | --------------------------------------------------------------------- |
| a card, a message       | what you can do to it; on touch, hold a message                       |
| a link, a file          | open, copy or download it, then the actions of what it is in          |
| selected text           | copy, then the actions of what it is in                               |
| a row with a `…` button | the same as that button: a list, a member, a team, a tag              |
| anywhere else           | commands marked `onPage`, search, a link to the page, back and reload |

A group such as **Move to** opens beside its line when the pointer rests on it;
`→` steps in and `←` out. On a phone it opens in place. Text boxes keep the
browser's menu, for spelling and paste, and Shift with a right-click always
shows it.

## How people find them

| Where            | What they see                                                   |
| ---------------- | --------------------------------------------------------------- |
| search box       | `⌘K` written inside it                                          |
| every tooltip    | the name and the key: "Finish E"                                |
| every menu       | the key at the right of the row                                 |
| palette          | the key beside each command, so using it teaches it             |
| `?`              | one sheet of all of them, searchable                            |
| after repetition | once, quietly: "Tip: `C` adds a card". Never again if dismissed |
| phones           | no key hints                                                    |
