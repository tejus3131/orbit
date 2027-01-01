# Feature: Direct messages and channels

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2027-01-01 · **Last verified:** 2027-01-01 · **Describes:** current · **Cards:** none
**Purpose:** Talking in a workspace outside a board: with a few people, or in a channel about one thing.

## What it does (user's words)

"I write to one person or a few, and only we can read it. For a subject that
concerns more people there is a channel, open to the workspace or only for some.
I see what is new, and my phone tells me when somebody writes to me."

## Rules & limits

- **Direct message:** 2 to 9 people, and always the same conversation for the
  same people (`open_dm`, `0181`). Nobody is added: with one more person it is a
  new one. The others see it with its first message, or when they open it.
- **Channel:** open or private, chosen when it is made and fixed after that. Anybody
  in the workspace reads an open one and joins to write. A private one exists only
  for the people in it. Managers name, archive and bring back, and say who is in
  it; admins of the workspace do that too for open ones.
- **Who may read:** `channel_access_of` alone decides
  ([ADR-0054](../../decisions/0054-private-talk-is-closed-in-one-place.md)).
  Owners cannot read a private one they are not in. An agent is refused
  too, unless its person ticked "Direct messages & channels" for that workspace; it
  then has 13 tools for them and no other tool sees them
  ([ADR-0056](../../decisions/0056-agents-in-private-talk-only-when-named.md), `0183`).
- **Messages** are the board chat's: the same list, text box, answers, files,
  editing and deleting ([board chat](./board-chat.md)). What differs is in
  `src/components/conversations/source.ts`.
- **Unread:** my place in each conversation is `channel_state.last_read_seq`.
  It moves when the newest message is on screen in a visible tab. A direct message
  counts everything; a channel counts when I am named, unless I chose otherwise.
  Anything new makes the name heavier.
- **Who is told** (`tell_of_message`, `0185`): being named or answered, also in
  an open channel one has not joined, and every other message where "every
  message" is on, which direct messages start with. All of it the same way
  ([notifications](./notifications-and-push.md)).
- **Live:** a notice names the conversation and the message, never the words
  (`src/lib/conversations/live.ts`). The app then reads that one message under its
  own rights.
- **Sharing a message:** its link, in any message or comment, shows that one
  message below to everyone there ([ADR-0059](../../decisions/0059-a-linked-message-is-shared.md)).
- **Offline:** what was open before can be read. Nothing can be sent.

## Checks

- `supabase/tests/78_direct_messages_channels.test.sql`,
  `supabase/tests/79_conversations_unread.test.sql`,
  `supabase/tests/80_agents_in_conversations.test.sql`
- `e2e/conversations.spec.ts`
