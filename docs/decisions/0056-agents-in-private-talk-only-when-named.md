# ADR-0056: An agent reads private talk only when its person ticked exactly that

**Status:** Accepted, amended by [ADR-0058](./0058-everything-includes-private-talk.md) · **Date:** 2027-01-01 · **Implementation:** implemented (`0183`, `supabase/functions/mcp/tools/conversations.ts`, `src/lib/mcp-permissions.ts`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

## Context

[ADR-0054](./0054-private-talk-is-closed-in-one-place.md) shut agents out of
direct messages and channels, and [ADR-0033](./0033-retention-and-private-conversations.md)
asked for a permission that is off by default. People work through their agents
and expect them to do there what they can do themselves. But what an agent reads
there was also written by others, who were not asked.

## Decision

- **A permission of its own, per workspace:** "Direct messages & channels". No
  default has it, and neither "Everything" nor the tick for a whole workspace
  includes it. It is ticked by its own name.
- **Older connections do not have it.** One from before permission lists may
  do everything else, but its person was never asked about this.
- **The one place stays.** `channel_access_of` still refuses an agent, unless
  this very call is one of the conversation tools, or a file tool, and was
  allowed in that workspace. Search, updates, notifications and every other
  tool still find nothing of private talk.
- **An agent may do what its person may, as its person.** What it writes is
  marked as written by an agent. Reading marks nothing as read.
- **Files follow the conversation:** the permission to read or write there, not
  the one for cards.

## Consequences (good, bad, and what this rules out)

- Good: a new tool is blind to private talk until it is named in
  `agent_talk_in`.
- An agent cannot search in conversations. It lists and reads them.
- The others in a conversation are not told that somebody's agent can read it.
  The privacy page says it can happen.

## Verification

- `supabase/tests/80_agents_in_conversations.test.sql`; the contract suite in
  `supabase/tests/mcp_contract/`; `src/lib/mcp-permissions.test.ts`.
