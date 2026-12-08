# RFC: data model — people are teams of one

**Type:** Plan · **Status:** Accepted · **Cards:** #340, #341 · **Author:** Claude, with Tejus Gupta · **Date:** 2026-12-08
**Owner:** Tejus Gupta <hello@tejusgupta.dev> · **Created:** 2026-12-08 · **Last verified:** 2026-12-08
**Describes:** target ("Today" lines are current)
**Review trigger:** a table, relation, access rule or trigger changes
**Purpose:** Agree the database shape behind the redesign before any migration is written.

## The idea

Your **account** is how you sign in. In each workspace you have one
**person team**: a team of one that carries your name, photo, status and
history there. A **group team** is what we call a team today. Both live in
one table, so there is one thing to mention, give access to, assign and
notify.

Every conversation (card comments, board chat, and later direct messages
and channels) is one thing: a **channel** holding messages.

A **seat** (a row in `team_members`) means "this account is in this team,
now". Access only ever comes through a seat.

## The core

```mermaid
erDiagram
    accounts ||--o{ team_members : "holds seats"
    accounts |o--o{ teams : "is the person behind"
    workspaces ||--o{ teams : has
    workspaces ||--o{ boards : owns
    workspaces ||--o{ tags : has
    workspaces ||--o{ workspace_invites : sends
    teams ||--o{ team_members : "has seats"
    teams ||--o{ board_access : "is granted"
    boards ||--o{ board_access : grants
    boards ||--o{ lists : has
    lists ||--o{ cards : holds
    cards ||--o{ card_assignees : "assigned to"
    teams ||--o{ card_assignees : takes
    cards ||--o{ card_tags : has
    tags ||--o{ card_tags : marks
    workspaces ||--o{ channels : has
    boards |o--o{ channels : "chat of"
    cards |o--o| channels : "comments of"
    channels ||--o{ messages : holds
    channels ||--o{ channel_access : "open to"
    teams ||--o{ channel_access : "is granted"
    channels ||--o{ channel_state : "tracked in"
    teams ||--o{ channel_state : "reads and tunes"
    teams ||--o| person_prefs : "keeps private"
    channels |o--o{ events : "scopes"
    teams ||--o{ messages : writes
    workspaces ||--o{ events : records
    teams ||--o{ events : "acts in"
    events ||--o{ notifications : causes
    accounts ||--o{ notifications : receives

    accounts {
        uuid id PK
        text email
        text default_name
        text default_photo
    }
    workspaces {
        uuid id PK
        text name
        int colour
        text board_creation
    }
    teams {
        uuid id PK
        uuid workspace_id FK
        text kind "person, group or everyone"
        uuid account_id FK "person only, empty once deleted"
        text name
        text photo
        text status
        text workspace_role "person only"
        time deactivated_at "group only"
    }
    team_members {
        uuid team_id FK
        uuid account_id FK
        text role "admin or member"
    }
    boards {
        uuid id PK
        uuid workspace_id FK
        uuid created_by FK "a person team"
        time retired_at
    }
    board_access {
        uuid board_id FK
        uuid team_id FK
        text access "view or edit"
    }
    lists {
        uuid id PK
        uuid board_id FK
        time deleted_at
    }
    cards {
        uuid id PK
        uuid list_id FK
        int number
        uuid created_by FK
        time resolved_at
    }
    card_assignees {
        uuid card_id FK
        uuid team_id FK
    }
    channels {
        uuid id PK
        uuid workspace_id FK
        text kind "board, card, channel or dm"
        uuid board_id FK "board and card only"
        uuid card_id FK "card only"
        text name "channel only"
        text dm_key "dm only, the set of people"
        int last_seq
        time archived_at
    }
    channel_access {
        uuid channel_id FK
        uuid team_id FK "channel and dm only"
        text access "read, post or manage"
    }
    channel_state {
        uuid channel_id FK
        uuid team_id FK "a person team"
        text level
        int last_read_seq
    }
    person_prefs {
        uuid team_id FK "a person team"
        int colour
        json collapsed_lists
    }
    messages {
        uuid id PK
        uuid channel_id FK
        uuid author FK "a person team"
        uuid reply_to FK "for threads later"
        text body
        int seq
        time deleted_at
    }
    tags {
        uuid id PK
        uuid workspace_id FK
        text name
    }
    card_tags {
        uuid card_id FK
        uuid tag_id FK
    }
    workspace_invites {
        uuid id PK
        text email
        text role
        text status
    }
    events {
        int id PK
        uuid workspace_id FK
        uuid board_id FK "optional"
        uuid channel_id FK "optional"
        uuid actor FK "a person team"
        uuid subject FK "optional team"
        text kind
        text audience
        bool agent
    }
    notifications {
        uuid id PK
        uuid account_id FK
        int event_id FK
        time seen_at
    }
```

## Around the account

These follow you, not a workspace.

```mermaid
erDiagram
    accounts ||--o{ api_tokens : "connects agents"
    api_tokens ||--o{ api_token_events : logs
    accounts ||--o{ mcp_auth_codes : authorises
    accounts ||--o{ push_subscriptions : "has devices"
    accounts ||--o| status_settings : "hours and presets"
```

**One rule:** anything inside a workspace points at your person team. Only
sign-in, devices, agent connections and your inbox point at your account
(an invite arrives before you have a person team). `person_prefs` is its
own table because everyone in a workspace can read a team row.

## Rules for a person team

| Rule                                            | Held by                                                |
| ----------------------------------------------- | ------------------------------------------------------ |
| one per account per workspace                   | unique index                                           |
| exactly one seat while you are in, none after   | one guard                                              |
| only you change its name, photo and status      | row policy                                             |
| nobody can add members, rename or deactivate it | same guard                                             |
| names may repeat; group names stay unique       | index on groups only (today every team name is unique) |
| hidden from team lists                          | `kind = 'group'` filter                                |

## Access, in one rule

Join `board_access` to your seats. Take the first that applies:

1. a grant to your person team
2. you created the board
3. you are a workspace owner or admin
4. the best grant among your groups

No seat, no access. Today this needs two grant tables and a separate
membership check.

## Life of a person

| Moment           | What happens                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| join             | person team created, one seat there and one in `everyone`, role from the invite                 |
| join a group     | one more seat                                                                                   |
| leave or removed | all your seats deleted; board grants, channel grants and open assignments cleared; DM rows kept |
| return           | same account finds the same person team; new seat, nothing else comes back                      |
| delete account   | seats deleted, `account_id` emptied; name, photo and words stay                                 |

No status column is needed. A seat means active. No seat means **Former
member**. No account means **Deactivated**.

## Mentions and notifications

`@` always names a team. Saved `user:` mentions are rewritten once to name
the person team, with no translation layer. To notify, take every seat of that team and write
one row per account. A person and a group are the same code.

A notification points at the event that caused it, instead of copying the
card, board, actor and text as it does today. One inbox per account; the
event says which workspace, so "this workspace only" is a filter. Losing
access hides the content; "you were removed" stays readable.

## Channels

| Kind      | Is                                   | Exists             | Access comes from        |
| --------- | ------------------------------------ | ------------------ | ------------------------ |
| `board`   | a board's chat                       | with the board     | the board's access       |
| `card`    | a card's comments                    | with the card      | the board's access       |
| `channel` | a lasting room; teams join and leave | someone creates it | its own `channel_access` |
| `dm`      | a private talk between people        | first message      | its own `channel_access` |

Board and card channels store **no** access rows. Copying board access
into them would mean keeping two things in step.

### Who can do what

|         | Read         | Post         | Add or remove            | Delete others' messages     |
| ------- | ------------ | ------------ | ------------------------ | --------------------------- |
| card    | board view   | board view   | follows the board        | owners, admins, team admins |
| board   | board view   | board edit   | follows the board        | owners, admins, team admins |
| channel | `read`       | `post`       | `manage`                 | `manage`                    |
| dm      | participants | participants | nobody, the set is fixed | nobody                      |

Everyone may edit and delete their own. The first two rows are today's
rules, unchanged.

- **One function** answers "what may this person do in this channel".
  Messages, search, notifications, history and live updates all ask it.
- `read` without `post` makes an announcement channel.
- A **public** channel grants the `everyone` team. A **private** one grants
  chosen teams.
- Whoever has access sees the whole history. Losing access hides it; what
  you wrote stays.
- Owners and admins **cannot** read a private channel or DM they are not
  in. A channel with nobody left is archived.

### Direct messages

- People only, 2 to 9. A group team would let a later joiner read old
  private talk.
- One DM per set of people (`dm_key`). Adding someone starts a new DM.
- A DM belongs to the person teams in it, so leaving or deleting an
  account removes nothing.
- With fewer than two people still seated it is read only: no new
  messages, history kept. When someone returns, it opens again.

### The `everyone` team

One per workspace, and everyone in it holds a seat. It makes public
channels, workspace-wide board access and `@all` ordinary team grants.

### Notifications

Two separate things:

|              | Shows                               | Comes from                            |
| ------------ | ----------------------------------- | ------------------------------------- |
| unread       | a count beside the channel          | `last_seq` minus your `last_read_seq` |
| notification | an item in your inbox, maybe a push | your level for the channel            |

Levels stay as today: `all`, `mentions_team`, `direct`, `none`.

| Kind           | Your default                                                               |
| -------------- | -------------------------------------------------------------------------- |
| dm             | `all`                                                                      |
| channel, board | `mentions_team`                                                            |
| card           | `all` if you created it, are assigned or have posted; else `mentions_team` |

"Has posted" is new. Today only the creator and assignees follow a card.

Because unread is a count, `all` no longer files a quiet inbox row for
every message, as it does today.

### Sending

One database function posts every message: checks access, takes the next
`seq`, writes the message and its event, and notifies. Web and agents both
call it, which closes today's gap where agent comments ignore chat levels.

An event in a channel is visible only to those who can read the channel,
so a DM never shows in workspace history or feeds. Agents get DMs only
through their own permission, off by default.

### Now and later

| Now                                                        | Later                                             |
| ---------------------------------------------------------- | ------------------------------------------------- |
| the four tables                                            | channels and DMs on screen, and their agent tools |
| board and card channels, existing messages moved           | threads, reactions, pins, files                   |
| the access function, answering "no" for `channel` and `dm` | live updates for channels without a board         |

The last row on the right needs an addition to
[ADR-0030](../decisions/0030-realtime-v2-design-decisions.md).

## Triggers

**Today: 117.**

| Job                                  | Count |
| ------------------------------------ | ----- |
| live updates to open screens         | 35    |
| refuse a change that must not happen | 26    |
| bump a version number                | 19    |
| fill in a column                     | 18    |
| counters, cleanup, tags, sign-up     | 10    |
| rate limits                          | 9     |

What this model changes:

- comments and chat become channels, so their paired triggers become one set
- one access table, so the paired access triggers become one set
- one leave rule on `team_members` replaces the creator handover
- one new guard for person teams

The live-update triggers were designed recently
([ADR-0030](../decisions/0030-realtime-v2-design-decisions.md)); this RFC
does not reopen them.

## Simplifications

S1 to S7 were agreed on 2026-12-08. Recorded as
[ADR-0031](../decisions/0031-people-are-teams.md),
[0032](../decisions/0032-every-conversation-is-a-channel.md) and
[0033](../decisions/0033-retention-and-private-conversations.md).

| #   | Change                                                                                                       | Gain                                                      | Cost                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------- |
| S1  | `teams` holds people and groups                                                                              | one target for mention, access, assignment, notify        | every list of teams must filter by kind                                   |
| S2  | `board_access` + `board_team_access` → one                                                                   | one access rule                                           | policies rewritten                                                        |
| S3  | `card_comments`, `board_messages`, `chat_seq`, `chat_prefs`, `chat_seen` → channels, messages, channel state | one write path and one access rule for every conversation | data move; live updates and agent tools change                            |
| S4  | notifications point at events                                                                                | no copied fields; history and inbox agree                 | events must cover workspace things first                                  |
| S5  | drop `workspaces.owner_id`; owner is only a role                                                             | no pointer to keep in step                                | owner checks rewritten                                                    |
| S6  | `boards.created_by` never moves                                                                              | the handover rule disappears                              | reverses part of [ADR-0024](../decisions/0024-workspace-owns-entities.md) |
| S7  | drop `card_attachments`, `board_counters`, `username`                                                        | less to carry                                             | confirm no database function needs them                                   |

For S7: the app reads none of the three. `board_counters` is only used for
a board with no workspace.

## Today to proposed

| Today                                  | Proposed                                                           |
| -------------------------------------- | ------------------------------------------------------------------ |
| `profiles`                             | `accounts`                                                         |
| `workspace_members`                    | the person team and its seat                                       |
| `user_status`                          | status on the person team; hours and presets stay with the account |
| `teams`, `team_members`                | kept, wider                                                        |
| `board_access`, `board_team_access`    | `board_access`                                                     |
| `card_comments`, `board_messages`      | `messages` in `channels`                                           |
| `chat_prefs`, `chat_seen`, `chat_seq`  | `channel_state`, `channels.last_seq`                               |
| every `user_id` on content and history | the person team's id                                               |
| everything else                        | unchanged                                                          |

## Decided

By the maintainer on 2026-12-08, besides S1 to S7:

- The account keeps a default name and photo to fill a new person team.
- A card can be assigned to a group team. Its seats are notified, and it
  shows under their cards. Leaving the group removes it from yours.
- Breaking changes are fine at this stage. Data is still kept, so the
  migration starts with a backup.
- DMs are people only, belong to person teams, go read only with one
  person left, and keep their history.

## Also decided

By the maintainer on 2026-12-08.

**Same email after deleting an account.** A 30-day grace period: signing in
within it cancels the deletion and everything is as before. After it, a
new account gets a new person team. Linking by email later would mean
keeping the address of a deleted account, and a reused work address would
hand a new hire the old person's DMs.

**Owners reading private channels and DMs.** No, including exports: a
workspace export leaves them out, and your own export holds what you can
read. If a customer ever needs it, add it as a setting members are told
about, applying only to messages sent after it is on. Orbit is not
end-to-end encrypted, so whoever runs the database can technically read
them; the privacy page should say so.

**Agents and DMs.** A separate permission, off by default.

The order of work is in the
[implementation plan](./2026-12-redesign-implementation-plan.md).
