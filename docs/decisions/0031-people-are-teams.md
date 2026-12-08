# ADR-0031: A person in a workspace is a team of one

**Status:** Accepted · **Date:** 2026-12-08 · **RFC:** [data model](../rfcs/2026-12-data-model.md) · **Implementation:** in progress (stage 1, slices 1 and 2)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target · **Last verified:** 2026-12-08

## Context

Workspace content points at accounts. Leaving or deleting an account then
removes or anonymises what a person wrote, and mentions, access,
assignment and notifications each handle people and teams separately.

## Decision

1. `teams` holds people and groups, told apart by `kind` (`person`,
   `group`, `everyone`). In each workspace a person has one person team,
   carrying name, photo, status and role there. It is never deleted.
2. Access comes only through a **seat** (`team_members`). Leaving deletes
   every seat in the workspace.
3. Anything inside a workspace points at a team. Sign-in, devices, agent
   connections and the inbox point at the account.
4. One `board_access` table. Owner is a role, not a pointer, and a board's
   creator never moves.
5. Mentions name a team. Saved `user:` mentions are rewritten once.
6. A notification points at the event that caused it.

This supersedes ADR-0024's creator handover (points 3 to 5 of its
decision). Its rule that access needs membership stands, as the seat.

## Consequences

- **Good:** one target to mention, grant, assign and notify; history
  survives people.
- **Bad:** nearly every table and permission check changes; team lists
  must filter by kind. Team names are not unique, so people's may repeat.
- **Rules out:** a separate profile table, and any access without a seat.

## Verification

pgTAP: no seat means no access, whatever grants remain; leaving and
returning gives the same person team with nothing else restored; every
author and actor column references `teams`.
