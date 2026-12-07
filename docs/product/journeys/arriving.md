# Arriving

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code)  
**Review trigger:** sign-up, invites, onboarding or a public page changes  
**Purpose:** Walk every way a person reaches Orbit, from a first visit to coming back.

Marks: **(new)** needs something Orbit does not have today.

## A · Not signed in

### A1 · First visit

**Wants:** to know what this is and whether to try it.
**Today:** the name, one line and a sign-in link.
**Proposed:** one sentence on what Orbit is, one picture of a real board,
one button **Start free**, a quiet **Sign in**. Footer: Privacy, Terms,
Contact, Docs. No panes.

### A2 · Privacy, terms, contact

**Wants:** to check before trusting, or to reach a person.
**Today:** `/legal/privacy`, `/legal/terms` and `/contact` exist; terms and
privacy are linked from sign-in, not from the home page.
**Proposed:** linked from every public footer, and from **You** when
signed in. Readable text, a way back.

### A3 · Docs and blog

**Wants:** to learn how it works, mostly how to connect an agent.
**Today:** `/docs/mcp`. There is no blog.
**Proposed:** Docs in the public header. A blog gets a place there only
when it exists (decision 8).

### A4 · A broken or private link

**Wants:** the thing someone sent.

| If                                  | Then                          |
| ----------------------------------- | ----------------------------- |
| the page doesn't exist              | "Not found", with a way home  |
| it is private and you're signed out | sign in, then land on it (B3) |
| it is private and you lack access   | T5                            |

## B · Getting in

### B1 · Sign up

**Wants:** in, with the least typing.
**Today:** email link, Google, GitHub or passkey; no password. A new
email account is named after the start of the address. A passkey is
offered afterwards.
**Proposed:** one screen, same for new and returning. After the first
sign-in, ask **"What should we call you?"** filled in already, then go to
C2 or D1. Offer the passkey later, after the first card, not before.

| If                                 | Then                                                    |
| ---------------------------------- | ------------------------------------------------------- |
| waiting for the email              | "Check your inbox", the address, Resend, Change address |
| the link is old or used            | say so, one button to send another                      |
| opened on another device           | that device signs in; the first says where to continue  |
| a provider or passkey is cancelled | nothing happens, no error                               |

### B2 · Sign in

**Wants:** back to work. One tap with a passkey, then E1.

### B3 · A link while signed out

**Wants:** that exact thing. Sign in, then land on the same board, card,
comment tab and all. Today the page comes back.

## C · Invites

### C1 · Open an invite link

**Wants:** to see who is asking, then join.
**Today:** signed out, you sign in first; signed in, opening the link
joins at once and lands on the boards.
**Proposed:** one screen first: **who** invited you, **which**
workspace, **your role**, **which email**; **Join** and **Not now**
**(new: reading an invite without accepting it)**. Signed out, the same
screen shows, and Join leads through sign-in and back. After joining: D3.

### C2 · Sign up with an invite waiting

**Wants:** the team's space, not an empty one of their own.
**Today:** "Create your workspace" shows, with a line telling you to use
the email; the invite also sits in the bell.
**Proposed:** go straight to the C1 screen. "Not now" leads to D1, and
the invite stays in the bell. Several invites: list them, join any.

### C3 · Invited while already using Orbit

**Wants:** not to be interrupted. A bell item that expands to the same
facts with **Join** and **Decline**. Never a redirect. Joining offers
"Go to Acme" and leaves you where you are.

### C4 · The invite can't be used

| If                                          | Then                                                |
| ------------------------------------------- | --------------------------------------------------- |
| expired (seven days)                        | say so, name who to ask                             |
| signed in as another address                | show the invited address masked, **Switch account** |
| already a member                            | open that workspace                                 |
| revoked, or the domain is no longer allowed | say it can't be used, link home                     |

## D · First run

### D1 · Brand new, no workspace

**Wants:** to start. One field, **name your workspace**, one button. A
line below: "Expecting an invite? Open it from your email." Then D2.

### D2 · New workspace, no board

**Wants:** to see it work. One field, **name your first board**. The
board opens with To do, In progress, Done and the cursor in a first card.
After that card, offer **Invite your team** and **Connect an agent**
once each, both dismissible. Today a new workspace shows an empty board
list with a "+ New board" button.

### D3 · Newly joined member

**Wants:** to know where they are and what is theirs.
**Proposed:** open the first board they can see, with one dismissible
line: "You're in Acme. Mira invited you."

| If                                    | Then                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| no board is shared with them          | "Nothing shared with you yet", name an owner, **Ask for access** **(new: asking without a particular board)** |
| something is already assigned to them | it is waiting in the bell                                                                                     |

## E · Coming back

### E1 · Come back

**Wants:** to carry on, and to know if anything needs them.
**Today:** the board list.
**Proposed:** the **last board you had open**, same filter and scroll
**(new)**. What changed is the bell's number. Nothing pops up.

| If                                    | Then                                            |
| ------------------------------------- | ----------------------------------------------- |
| that board was retired or you lost it | the next recent board, with one line saying why |
| you opened a specific link            | that link wins                                  |
| no connection                         | the saved board, read only (F1)                 |

### E2 · Switch workspace

**Wants:** the other team. Workspace name, top left. Opens your last
board there. The bell covers all workspaces and names which.
