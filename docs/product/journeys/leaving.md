# Leaving, removal and deletion

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** membership, account deletion, export or the privacy policy changes  
**Purpose:** Design the end of a membership or account, and the workspace profile that keeps history readable afterwards (cards #340, #341).

## The workspace profile **(new, #340)**

You have one **account** (how you sign in) and one **profile in each
workspace** (who you are there).

| Belongs to the account                  | Belongs to the workspace profile       |
| --------------------------------------- | -------------------------------------- |
| email, passkeys, sign-in, devices, push | name, photo, status                    |
| light or dark, shortcuts, sounds        | workspace colour, collapsed lists      |
| agent connections                       | role, teams, board access, assignments |

Everything written in a workspace points at the profile. Your first join
copies your account name and photo into it; after that you change it per
workspace. Agents act as your profile there, marked ◆. Members see each
other's email, as they do today.

**Cost:** every reference to a person moves. A profile is stored as a team
of one; the shape is in the [data model RFC](../../rfcs/2026-12-data-model.md),
which also revisits ADR-0024.

## What the workspace keeps

**Content belongs to the workspace.** A person leaving does not change it.

| Thing                                                | Leave or removal                          | Account deletion       |
| ---------------------------------------------------- | ----------------------------------------- | ---------------------- |
| cards, comments, chat, files, history                | stay, under their name                    | stay, under their name |
| name and photo on the profile                        | stay                                      | stay                   |
| the mark beside the name                             | "Former member"                           | "Deactivated"          |
| boards they created                                  | stay credited to them; admins manage them | same                   |
| board access, team seats, assignments on open cards  | removed                                   | removed                |
| agent connections to this workspace                  | stop working here                         | erased                 |
| email, sign-in, passkeys, devices, push, preferences | kept with the account                     | **erased**             |

Today deleting an account **removes** the person's comments and messages,
and history often reads "Someone".

A person may ask for their name and photo to be removed. The profile then
reads "Deleted user" everywhere; the words they wrote stay.

## Legal footing

This is a product proposal, not legal advice. Have it checked before launch.

- Do **not** rest it on consent. Consent can be withdrawn at any time,
  which would undo the record.
- Terms: the workspace owns its content. Privacy: say exactly what stays,
  why, and how to ask for removal.
- Show a plain notice when joining a workspace: "What you write here stays
  with this workspace, with your name, even if you leave."
- Honour removal requests (a right under GDPR and India's DPDP Act that a
  notice cannot remove).
- **Today the privacy page is wrong:** it says deleting an account removes
  your boards, cards and chats. They stay with the workspace. Fix it
  before any of this.

## Journeys

### X1 · Leave a workspace

**Wants:** out, without breaking others' work. **Workspace name → Leave**.
One screen first:

- what stays (your words, your name) and what goes (your access)
- your open assigned cards: **hand over to… · unassign**
- if you are the only owner: "Make someone else owner first", with the picker

Then: Home of another workspace, or "Create a workspace". Owners get a
bell item; the timeline records it.

### X2 · Be removed

**Wants** (theirs, not chosen): to understand. A bell item and an email:
"You were removed from Acme." Open screens in Acme show "You no longer
have access" and offer your other workspaces. Saved offline copies of Acme
are deleted from the device. Today nothing is sent.

The admin who removes someone sees the same checklist as X1 before
confirming.

### X3 · Delete your account

**Wants:** to be gone, knowingly. **You → Your data**:

1. **Export** offered first.
2. A list per workspace: what stays, boards passing to whom, anything
   blocking (you are sole owner of a workspace with others).
3. Optionally: "Also remove my name and photo".
4. Type to confirm; a fresh sign-in check.

Afterwards: the landing page, and one confirmation email.

### X4 · Delete a workspace

**Wants:** to close it for good. Allowed when you are its only member and
no board is active (#342; today any card blocks it forever). The screen
lists the unmet conditions as a checklist with links, offers an export,
lists what will be destroyed, and asks for the workspace's name.

### X5 · Come back

Invited again, you get the **same profile** and your history reconnects.
Access and team seats start empty.

### X6 · Ask for your name to be removed

For people who already left: a form on the contact page, confirmed by a
link to the account email, or by hand where no account remains.
