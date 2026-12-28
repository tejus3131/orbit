# ADR-0040: Agents read their own updates, not the person's bell

**Status:** Accepted · **Date:** 2026-12-28 · **Implementation:** done (verified 2026-12-28)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-28

## Context

An agent had one inbox, its person's. It held the agent's own echoes. It never
held the person's answer to the agent's question, because nobody is told of
their own doing. An agent that marked it read emptied the person's bell. And
finishing a card took four calls, after which the person might hear nothing.

## Decision

- **`get_updates` reads the board's events, not notifications**: what people did
  on cards this connection acted on, mentions of its person, new assignments.
  Never the connection's own changes.
- **Each connection has one place, and moves it itself** by sending back the
  position of what it has dealt with. Nothing is marked by reading, so a run
  that dies gets the same items again. Runs that share a connection can each
  keep their own position instead.
- **`finish_card` ends the work in one transaction**: comment, status line,
  links, move, release, and one quiet notice to the people concerned.

## Consequences (good, bad, and what this rules out)

- The agent sees answers, and the person's bell is theirs alone.
- An item can come twice, never not at all. Agents must cope with a repeat.
- Another connection of the same person is someone else only in mentions and
  assignments: what other agents do on a card is not in the list, or two agents
  could answer each other for ever.
- A connection finds its cards by what it did there in the last 30 days.

## Verification (how we'll know it's implemented: test, metric, query)

`supabase/tests/68_agent_updates_finish.test.sql`.
