# ADR-0057: Every notification goes one way, into one list

**Status:** Accepted · **Date:** 2027-01-01 · **Implementation:** implemented (`0185`, `src/server/notify.ts`, `src/sw.ts`, `src/components/inbox/`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

## Context

There were three ways to hear of something. Mentions had a row, a sound and a
push. Chat at "every message" had a row in a second, folded section, and
nothing else. A direct message had a push and no row, so no sound and no notice
inside Orbit. People could not tell where to look, and missed messages.

## Decision

- **A notification is a row.** Whatever tells a person something writes one, and
  the list, the sound, the toast and the push all follow from it.
- **One list.** No second section. Two kinds stay without a sound because they
  can wait: finished work, and an agent's comment on a card one follows.
- **A conversation is one row** while nobody is named in it: the newest message
  replaces the last.
- **Named in an open channel is told,** joined or not. They may read it already.
  `@All` stays the people in it.
- **The row says what the message says.** Edited with it, and deleted with it.
- **It opens the thing itself,** the message or comment, marked when one arrives.
- **Agents still see none of it:** the rows of conversations stay behind
  [ADR-0054](./0054-private-talk-is-closed-in-one-place.md).

## Consequences (good, bad, and what this rules out)

- Good: a new kind of event needs one row, and gets the rest.
- The first 200 letters of a private message stand in `events` as well, under
  the same access rule.
- A followed card's comments now make a sound and a push. Whoever wants less
  sets that card to mentions.

## Verification

`supabase/tests/79_conversations_unread.test.sql`, `src/server/agent-push.test.ts`,
`scripts/sw-push.test.mjs`, `e2e/conversations.spec.ts`.
