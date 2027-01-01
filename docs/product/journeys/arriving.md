# Arriving

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** sign-up, invites, onboarding or sign-in changes  
**Purpose:** Walk every way a person reaches Orbit, from a first visit to coming back.

Marks: **(new)** needs something Orbit does not have today.

The public site's own journeys are in [Public site and email](./public.md).

## B · Getting in

### B1 · Sign up

**Wants:** in, with the least typing. **From:** landing, a shared link, an
invite, an agent's consent page.
**Today:** two forms on one page. New people take Google, GitHub or an email link; a
passkey is for coming back. After the first sign-in the
[welcome page](../features/welcome-and-consent.md) asks for a name, a picture and the
terms, then goes on to the invitation or the app.
**Proposed:** one screen, the same for new and returning. After the first
sign-in: **"What should we call you?"**, already filled. Then C2 or D1.
Offer a passkey after the first card, not before.

| If                                 | Then                                                    |
| ---------------------------------- | ------------------------------------------------------- |
| waiting for the email              | "Check your inbox", the address, Resend, Change address |
| the link is old or used            | say so, one button to send another                      |
| opened on another device           | that device signs in; the first says where to continue  |
| a provider or passkey is cancelled | nothing happens                                         |
| the email never arrives            | after a minute: check spam, try another way             |
| already signed in                  | skip to where they were going                           |

### B2 · Sign in

**Wants:** back to work. A passkey is one tap, also offered in the email
field's autofill (today). Then E1. If a second account is on the device,
show which one is signed in under **You**.

### B3 · A link while signed out

**Wants:** that exact thing. Sign in, then land on it: board, card, tab,
comment. Today the page comes back, not always the spot.

### B4 · Sign out

**Wants:** this device to forget them. **You → Sign out** ends this device
only (today); **Sign out everywhere** is separate. Offline, warn about
unsent changes. Saved copies and push for this device are removed. Other
open tabs follow. Back must not show signed-in screens.

### B5 · The session runs out

**Wants:** to carry on. "Sign in again" over the current screen, then the
same spot with typed text intact. Never an empty board that looks real.

## C · Invites

### C1 · Open an invite link

**Wants:** to see who is asking, then join.
**Today:** signed out, you sign in first. Signed in, one screen says who
invited you, which workspace, your role and which email, with **Join** and
**Not now**.
**Proposed:** one screen first: **who**, **which workspace**, **your
role**, **which email**, and what stays if you later leave (see
[Leaving](./leaving.md)). **Join** or **Not now**. Signed out, the same screen shows and Join
leads through sign-in and back. After joining: D3.

### C2 · Sign up with an invite waiting

**Wants:** the team's space, not an empty one. Straight to the C1 screen.
Several invites: list them, join any. "Not now" leads to D1 and the invite
stays in the bell.

### C3 · Invited while already using Orbit

**Wants:** not to be interrupted. A bell item that expands to the same
facts with **Join** and **Decline**. Never a redirect. Joining offers "Go
to Acme" and leaves you where you are. Declining tells the inviter
**(new)**; today Deny only hides the buttons on that device.

### C4 · The invite can't be used

| If                                        | Then                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| expired (seven days)                      | say so, name who to ask                                                  |
| signed in as another address              | the invited address masked, **Switch account**                           |
| already a member                          | open that workspace                                                      |
| revoked, or the domain is not allowed now | say it can't be used, link home                                          |
| invited again after being removed         | one fresh bell item and email (today the bell item can be missing, #343) |

## D · First run

### D1 · Brand new, no workspace

**Wants:** to start. One field, **name your workspace**, one button. Below
it: "Expecting an invite? Open it from your email." Then D2. A failure
keeps the name typed (today).

### D2 · New workspace, no board

**Wants:** to see it work. **Name your first board** and pick a start:
**Blank · Bug triage · Sprint · Personal** (templates, #205). The board
opens with the cursor in a first card. After that card, offer **Invite
your team** and **Connect an agent** once each. Goal: first card within a
minute of sign-up (#176).

### D3 · Newly joined member

**Wants:** to know where they are and what is theirs. Home, with one line:
"You're in Acme. Mira invited you", the boards they can see and anything
already assigned.

| If                     | Then                                                         |
| ---------------------- | ------------------------------------------------------------ |
| no board is shared yet | name an owner, **Ask for access** **(new: without a board)** |

## E · Coming back

### E1 · Open Orbit again

**Wants:** to know if anything needs them, and to carry on. Home, with
**Continue** on top. Refresh or a restored tab returns exactly where they
were ([Navigation](./navigation.md)). Nothing pops up for old news.

| If                     | Then                                              |
| ---------------------- | ------------------------------------------------- |
| the last place is gone | no Continue; one line saying why                  |
| away more than a week  | "Around you" groups by day, with "Mark caught up" |
| no connection          | saved Home and boards, read only                  |

### E2 · Switch workspace

**Wants:** the other team. Workspace name, top left, or `⌘K`. The switch is
instant from saved data. You land on **that workspace as you left it**; the
first time, its Home. The bell covers all workspaces and names each.

### E3 · Install Orbit

**Wants:** it on the home screen or dock. Offered once, after real use, in
the left pane; steps shown for iPhone. Never a pop-up on first visit.
