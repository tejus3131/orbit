<!-- Paste into the card description. Keep every heading; write N/A + reason when a section doesn't apply. -->

## Problem

What is wrong or missing, from the user's (or agent's, or maintainer's) point of view.

## Evidence

- `path/to/file.ts:123` — what it shows
- metric / screenshot / linked card `#N`

## Proposal

The intended change, at the level of "what", not line-by-line "how".

## Acceptance criteria

- [ ] Testable statement 1 (how it's demonstrated: test name, preview video, query)
- [ ] Testable statement 2

## Assessment

- Size: XS | S | M | L (RFC) | XL (split) · Risk: low | med | high — why
- Layers: L0 … L5
- Security / scope: RLS, workspace isolation, MCP token scope
- Performance: perf mark + budget; round-trips on the hot path
- Network states: offline / slow / reconnect / expired session
- Failure states: where errors show, how the user recovers
- MCP / agents: tools, descriptions, skill
- Telemetry: event name(s)
- Rollout: flag, migration order, rollback

## Dependencies

- Blocked by: #N
- Blocks: #N

## Docs impact

- Files that change in the same PR

## Out of scope

- What this card deliberately does not do
