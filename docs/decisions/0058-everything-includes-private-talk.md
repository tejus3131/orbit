# ADR-0058: "Everything" for an agent includes private talk

**Status:** Accepted · **Date:** 2027-01-01 · **Implementation:** implemented (`src/lib/mcp-permissions.ts`, `src/components/authorize/`)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2027-01-01

## Context

[ADR-0056](./0056-agents-in-private-talk-only-when-named.md) left direct messages
and channels out of "Everything" and out of the tick for a whole workspace. Who
chose full power then found an agent that could not read their messages.

## Decision

- **"Everything" means everything,** private talk included, and the page says so
  in words where it is ticked. The full tick of one workspace does too.
- **The rest of ADR-0056 stands.** No default has it. Older connections do not
  get it, whatever they were given. A workspace that an agent creates comes
  without it.

## Consequences (good, bad, and what this rules out)

- Good: one word with one meaning.
- More agents will read what others wrote in private. The privacy page says that
  a person in a conversation can allow it.

## Verification

- `src/lib/mcp-permissions.test.ts`, `src/components/authorize/authorize-request.test.tsx`.
