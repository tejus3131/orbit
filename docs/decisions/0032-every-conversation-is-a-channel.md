# ADR-0032: Every conversation is a channel

**Status:** Accepted · **Date:** 2026-12-08 · **RFC:** [data model](../rfcs/2026-12-data-model.md#channels) · **Implementation:** partial (board and card channels; channels and DMs in the database, `0181`, [ADR-0054](./0054-private-talk-is-closed-in-one-place.md))

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target · **Last verified:** 2026-12-08

## Context

Card comments and board chat are two tables with paired triggers, rules
and tools. Direct messages and lasting channels are wanted later.

## Decision

1. `channels` of kind `board`, `card`, `channel` or `dm` hold `messages`.
2. Board and card channels take access from the board and store none.
   Channels and DMs have their own `channel_access`.
3. One function answers what a person may do in a channel. One database
   function sends every message, for web and agents.
4. Unread is a count from sequence numbers; the inbox gets only what the
   person's level asks for.
5. DMs hold 2 to 9 people, never group teams, and are read only when one
   person is left.
6. Board and card channels are built now. `channel` and `dm` exist in the
   schema and answer "no access" until their screens are built.

## Consequences

- **Good:** one write path and one access rule for all talk.
- **Bad:** existing messages move; live updates and agent tools change.
  Channels without a board need an addition to ADR-0030.
- **Rules out:** a table per kind of conversation, and copying board
  access onto channels.

## Verification

pgTAP per kind and level; a viewer can comment on a card but not post in
board chat, as today; web and MCP posts notify identically.
