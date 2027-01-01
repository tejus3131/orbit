# ADR-0059: The link of a message shares that one message

**Status:** Accepted · **Date:** 2027-01-01 · **Implementation:** implemented (`0186`, `src/lib/shared-messages.ts`, `src/components/board/SharedMessages.tsx`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

## Context

The link of a message, put into another conversation, was a name to whoever could
read the original and a dead end to everybody else. People share one message to
show it. [ADR-0054](./0054-private-talk-is-closed-in-one-place.md) keeps private
talk shut for everyone outside it, which is right for the conversation and wrong
for a message that somebody in it chose to show.

## Decision

- **Writing the link is the act of sharing.** Everyone who can read the message
  it stands in can read the linked one, below it, with its writer, time and files.
- **Only what the writer can read, at that moment.** A trigger checks it. An id
  alone opens nothing, and what was shared with me I cannot pass on. An agent
  without private talk shares none of it.
- **One message, not its conversation.** The way there is for people who have
  access. Others see that it came from a private place, not which one.
- **It is the message, not a copy.** Edits show. Deleted, it says so and nothing
  more. Taking the link out, or deleting the message that holds it, ends it.
- **Links written before this share nothing.** Their writers did not mean to.
- **An address reads as a name everywhere,** for each reader by their own rights:
  a conversation, a workspace, a board, a card, a person, a tag. In the text it
  stays an address, so no private name is stored in it.

## Consequences (good, bad, and what this rules out)

- Good: the same behaviour people know from other chat apps.
- Somebody in a private conversation can show what others wrote there, as they
  could by copying it. Its writer is not told. The privacy page says so.
- At most three messages are shared by one message.
- Agents read the link, not the shared message. They cannot pass through it.

## Verification

- `supabase/tests/81_shared_messages.test.sql`, `src/lib/shared-messages.test.tsx`,
  `e2e/conversations.spec.ts`.
