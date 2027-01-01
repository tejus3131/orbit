# ADR-0054: Private talk is closed in one place, and its people are fixed

**Status:** Accepted; its rule for agents is superseded by [ADR-0056](./0056-agents-in-private-talk-only-when-named.md) · **Date:** 2027-01-01 · **Implementation:** implemented (database, rights and files: `0181`; unread, notices and live updates: `0182`; screens: `src/components/conversations/`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

## Context

[ADR-0032](./0032-every-conversation-is-a-channel.md) made room for channels
and direct messages, and [ADR-0033](./0033-retention-and-private-conversations.md)
says who may not read them. Many functions touch messages: history, search,
files, tag merges and about forty agent tools. A rule repeated in each of them
would be forgotten in one.

## Decision

- **One function decides.** `channel_access_of` answers read, post, manage or
  nothing for every kind of conversation. The rules on messages, files,
  channels and their lists of people ask it.
- **Agents are refused in that same function.** The tool dispatcher marks its
  transaction, and for a marked one a channel or direct message does not exist.
  This is ADR-0033's "off by default". There is no permission to tick yet; one
  would be added here.
- **A direct message is its people.** Two to nine of them, always the same
  conversation for the same people, never changed. Writing to one person more is
  another conversation, so nobody added later reads what was said before.
- **Channels are open or private**, settled when they are made. Every member
  reads an open one and joins to write. Whoever is not in a private one, the
  owner of the workspace included, cannot learn that it exists.
- **Managers** rename, archive, add, remove, and delete messages. Owners and
  admins may do so in open channels too. In a direct message only the author
  deletes. When the last manager goes, whoever is in it longest takes over; a
  private channel without people is archived.
- **Nothing said there goes into a history.** No events, no backlinks, no
  mentions through the board's path.

## Consequences (good, bad, and what this rules out)

- Good: a new agent tool or screen is safe without knowing about private talk.
- An open channel cannot become private or the other way round. Make a new one.
- A private channel whose people have all left can be opened by nobody. Its
  messages stay stored.
- Not end-to-end encrypted: whoever runs the database can read it.
- The privacy page must say all this when the screens arrive, and the legal
  check of ADR-0033 comes before any release.

## Verification

- `supabase/tests/78_direct_messages_channels.test.sql`: every kind of
  conversation against its people, other members, an admin, the owner, an
  outsider, somebody who left, and an agent; files; that no event or notice
  comes of it.
- `supabase/tests/31_rate_limits.test.sql`: the limits on opening them.
