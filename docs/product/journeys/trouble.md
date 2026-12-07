# When things go wrong

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code)  
**Review trigger:** offline, sync, error or session behaviour changes  
**Purpose:** Say what a person sees and can do when something fails, so no failure is silent or a dead end.

Every failure answers three things: **what happened, is my work safe,
what can I do**.

| ID  | Happens                                                 | What they see                                                | They can                                                                        |
| --- | ------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| F1  | no connection                                           | "Offline · read only" in the top bar; edit controls say why  | read saved boards; typed comments are kept                                      |
| F2  | slow connection                                         | the change shows at once, a quiet "Saving…" only if it drags | carry on                                                                        |
| F3  | a change is refused                                     | it goes back, and a message says what and why                | Retry only if it could work; it stays listed in the top bar until cleared       |
| F4  | two people change the same thing                        | today the later save wins silently online                    | **(new)** "Asha changed this while you were editing": keep mine, or take theirs |
| F5  | access removed while looking                            | "You no longer have access", no content left behind          | go to another board, ask again                                                  |
| F6  | board retired, card finished or list removed while open | a line naming who; the view turns read only                  | Reopen if allowed                                                               |
| F7  | session ended                                           | sign in, then return to the same spot                        | carry on                                                                        |
| F8  | the app breaks                                          | the part that failed says so; the rest works                 | Retry, copy the error ID                                                        |
| F9  | a new version                                           | a quiet "Update ready"                                       | update when they like                                                           |

Offline stays read only, as already decided
([ADR-0026](../../decisions/0026-offline-is-read-only.md)). A change
already on its way when the connection drops is sent on reconnect.
