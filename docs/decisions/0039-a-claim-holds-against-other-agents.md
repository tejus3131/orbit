# ADR-0039: A claim holds against other agents

**Status:** Accepted · **Date:** 2026-12-28 · **Implementation:** done (verified 2026-12-28)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-28

## Context

A claim (`0155`) says which agent works on a card. It was a sign only: every
agent could still change the card. A run that had stalled past its claim came
back, moved or resolved a card that another run was working on, and resolving
wiped that run's claim.

## Decision

- **An agent's `claim_token` is checked on every change** (`update_card`,
  `move_card`, `resolve_card`, `set_card_status`). A token that is no longer the
  card's is refused with `ORB_CONFLICT`. A claim that ran out still counts for
  its holder until someone else takes the card.
- **Without a token, only another connection's claim stops it.** Agents that
  share one connection, or never learned to pass the token, keep working.
- **People are never stopped**, in the app or in a panel.
- **Comments, notes and links stay open to all.** Telling the holder something
  must always work.

## Consequences (good, bad, and what this rules out)

- A run that lost its card hears it at once and stops.
- Two runs on one connection that both leave out the token are still not kept
  apart. The tools and the skill tell them to pass it. Requiring it would break
  agents in use today.
- An agent that oversees others through its own connection cannot resolve a
  card while one of them holds it.

## Verification (how we'll know it's implemented: test, metric, query)

`supabase/tests/67_agent_safety.test.sql`.
