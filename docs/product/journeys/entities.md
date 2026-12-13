# Entities and their history

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** a table, event kind, visibility rule or lifecycle changes  
**Purpose:** Name every thing in Orbit, its life from start to end, and the history that records it, so a workspace is a complete time capsule.

## The rule

**Everything has a life, and every change in it is written down once:** who,
what, which thing, when, and whether an agent did it. Nothing is edited out
of the past. Timelines, tag pages, the Home feed and later dashboards are
all views of that one record.

## Where it stands today

One `events` table records board things: cards (created, renamed,
description, priority, moved, tags, assignees, finished, reopened,
mentioned), boards (created, renamed, retired, revived), lists (created,
deleted), chat and comments, and a workspace join.

**Every event must belong to a board**, and is visible to whoever can open
that board. So roles, invites, leaving, teams, tags, access, settings and
agent connections have no history at all. Web writes also save the change
and its event separately, so an event can be lost.

## Every entity

**Bold** history is new.

| Entity                      | Born               | Changes                     | Ends                                 | History to keep                                                                  |
| --------------------------- | ------------------ | --------------------------- | ------------------------------------ | -------------------------------------------------------------------------------- |
| Account                     | first sign-in      | email, passkeys, devices    | deleted                              | private to you: **sign-ins, passkeys, export, deletion**                         |
| Workspace                   | created            | name, colour, rules         | deleted when empty                   | **every setting change**                                                         |
| Workspace profile **(new)** | joining            | name, photo, status         | deactivated, never removed           | **joined, renamed, left, removed, returned, deactivated**                        |
| Membership                  | join               | role                        | leave or removal                     | join today; **role changes, leaving, removal**                                   |
| Invite                      | sent               | resent                      | accepted, declined, revoked, expired | **all of them**                                                                  |
| Team                        | created            | name, members, board access | deactivated, reinstated              | **all of them**                                                                  |
| Board                       | created            | name, description, access   | retired, revived                     | today, plus **description, access, delegation**                                  |
| List                        | added              | name, description, order    | deleted (row kept)                   | today, plus **renamed, described, reordered**                                    |
| Card                        | added              | all fields, moves           | finished, reopened; never deleted    | today; **reorder within a list stays unrecorded**                                |
| Comment, message            | sent               | edited                      | tombstone                            | today, plus **edited, deleted**                                                  |
| Tag                         | typed              | renamed, described          | merged; never deleted                | uses today; **renamed, described, merged**                                       |
| Access request              | mention or ask     |                             | granted or denied                    | **both ends**                                                                    |
| Agent connection            | consent            | renamed, permissions        | revoked                              | scope changes today (`api_token_events`); **its actions, per connection** (#211) |
| Notification                | caused by an event | read                        | kept                                 | none: it is a view of an event                                                   |
| Status                      | set                | edited                      | cleared or expired                   | none: **deliberately forgotten**                                                 |
| Preferences                 | first change       | edited                      | with the account                     | none                                                                             |

Later features add: sprint, card link, attachment, checklist item,
webhook, API key, deleted-to-trash. Each is born with its history, or it
is not done.

## Who sees which history

| History about                                                | Visible to                              |
| ------------------------------------------------------------ | --------------------------------------- |
| a board and what is on it                                    | whoever can open the board              |
| people joining and leaving, teams, tags, board creation      | every member                            |
| roles, invites, access changes, workspace settings, removals | owners, admins and the person concerned |
| an agent connection                                          | its owner                               |
| an account                                                   | its owner                               |

A feed or timeline never shows a name or title the reader couldn't open.

## What the record needs

| Change                                                       | Why                                                   |
| ------------------------------------------------------------ | ----------------------------------------------------- |
| board becomes optional on an event                           | workspace events have no board                        |
| each event states its audience and, if any, its subject      | the three visibility levels above                     |
| actor and subject point at the **workspace profile**         | history survives people leaving                       |
| change and event are written in one database call (ADR-0005) | none can be lost                                      |
| nothing cascades history away                                | today deleting a board or card row deletes its events |
| names are resolved from the profile when shown               | so a removal request can be honoured everywhere       |
| a per-entity read and a grouped workspace read               | timelines and Home, each in one request               |

## Where each timeline appears

| Thing     | Where                                   |
| --------- | --------------------------------------- |
| card      | Activity tab                            |
| board     | board `…` → History **(new)**           |
| tag       | tag page → History (today)              |
| person    | their page → Activity **(new)**         |
| team      | team page → History **(new)**           |
| workspace | settings → History **(new)**, and Home  |
| agent     | You → Agents → the connection **(new)** |

Every line links to the thing, at the exact spot, with back working.
