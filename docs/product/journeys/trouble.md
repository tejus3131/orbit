# When things go wrong

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** offline, sync, error or session behaviour changes  
**Purpose:** Say what a person sees and can do when something fails, so no failure is silent or a dead end.

Every failure answers three things: **what happened, is my work safe, what
can I do**.

| ID  | Happens                                               | What they see                                                | They can                                      |
| --- | ----------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------- |
| F1  | no connection                                         | "Offline · read only" in the top bar; write controls say why | read saved screens; typed text is kept        |
| F2  | slow or half-working connection                       | saved content, then "Saving…" only if it drags               | carry on                                      |
| F3  | a change is refused                                   | it goes back, and says what and why on the thing             | Retry if it can work; it stays in the tray    |
| F4  | two people change the same thing                      | today the later save wins silently                           | **(new)** "Asha changed this": mine or theirs |
| F5  | access removed while looking                          | "You no longer have access", nothing left behind             | go elsewhere, ask again                       |
| F6  | board retired, card finished, list deleted while open | a line naming who; read only                                 | Reopen or Revive if allowed                   |
| F7  | session ended                                         | sign in over the screen, same spot after                     | carry on (B5)                                 |
| F8  | one part of the app breaks                            | that part says so; the rest works                            | Retry, copy the error ID                      |
| F9  | a new version                                         | "Update ready"                                               | update when they like                         |
| F10 | the connection returns                                | queued changes send; a quiet "Back online"                   | nothing needed                                |
| F11 | a queued change is refused on reconnect               | listed with what it was                                      | copy the text, retry, discard                 |
| F12 | the server is down                                    | saved content and a plain notice                             | wait; it retries                              |
| F13 | too many requests                                     | "Slow down a moment", with when                              | wait                                          |
| F14 | storage on the device is full or blocked              | Orbit works, without offline copies                          | free space                                    |
| F15 | the browser blocks push, audio or passkeys            | what is blocked and how to allow it, once                    | allow, or ignore                              |
| F16 | an old or unsupported browser                         | what won't work                                              | update                                        |
| F17 | same account in two tabs                              | both stay in step; sign-out reaches both                     | nothing needed                                |
| F18 | a limit is hit (characters, files, quota)             | the limit and current size, before sending                   | shorten, remove                               |
| F19 | a page that doesn't exist, or a bad link              | "Not found" with search and Home                             | go back                                       |
| F20 | an invite or email link is used up                    | which one, and how to get another                            | request again                                 |

Offline stays read only
([ADR-0026](../../decisions/0026-offline-is-read-only.md)).
