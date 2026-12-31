# Agents

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** MCP tools, permissions, consent or agent features change  
**Purpose:** Walk how a person connects an agent, limits it, sees what it did and takes it back.

Marks: **(new)** needs something Orbit does not have today.

**One rule:** an agent acts as you, never beyond what you allowed or could
do yourself, and everything it does is marked ◆ agent, everywhere.

### G1 · Learn how

**Today:** **You → Agents** shows the address to paste, with a copy button.

**Wants:** to know if their tool works. `/docs/mcp`: pick the client
(Claude, ChatGPT, Cursor, VS Code, Windsurf), copy one thing (#189).

### G2 · Connect

**Wants:** help, safely. Paste Orbit's address into the agent; it opens the
**consent page**: which app, a name for the connection, then per workspace
what it may do, with a sensible default and **Allow** / **Deny**.

| If              | Then                                                                                 |
| --------------- | ------------------------------------------------------------------------------------ |
| signed out      | sign in, return with the request intact                                              |
| allowed         | a tick, then the app opens. If this tab is still here: **Open** the app, or close it |
| denied          | a final "Nothing was shared"                                                         |
| back or refresh | "You already answered this request", never the old form                              |
| request expired | "Start again from your app"                                                          |

### G3 · First thing it does

The first agent action shows in the bell once: "Claude made its first
change", linking to it. This is the moment of trust.

### G4 · Watch it work

On screen, agent changes glide and are labelled like anyone's. Home groups
them: "Your agent changed 3 cards". Each connection has a **log**: what it
read and changed, last used (#211).

### G5 · Undo what it did

From the log or the timeline, **Undo** where the action is reversible
(move, finish, edit) **(new)**.

### G6 · Narrow, pause, revoke

**You → Agents → a connection:** rename, change permissions in plain words,
**Revoke** (stops at the next call). A role change narrows it
automatically (today).

### G7 · An agent hits a limit

The agent gets a clear error with what would allow it (#207). When it
mentions someone who can't see the board, it is told and asks its person
(#208). You may get "Claude needs permission to …" with **Allow** **(new)**.

### G8 · Give an agent the know-how

**You → Agents → add the Orbit skill** opens the docs: one command installs
it for every project or for one, or save the file by hand (#209, today).
The same page has a rules template to copy into the agent's instructions
file, for an agent that works while its person oversees the board.

### G9 · Automate **(new, #210, #275)**

| Thing         | Journey                                                                                 |
| ------------- | --------------------------------------------------------------------------------------- |
| webhooks      | **Workspace → Integrations**: address, events, a secret shown once; delivery log, retry |
| API keys      | publishable and secret key, scoped to a board; shown once, rotate, revoke               |
| a public form | an embeddable "report a bug" form that creates a card; shows similar open reports first |

For the form's visitor: submit, get "Thanks, here is your reference", and
see its status. Rate limited; never shows anything else on the board.

**Note:** the vision says MCP is the one integration surface. Webhooks and a
public API change that and need a decision record first.
