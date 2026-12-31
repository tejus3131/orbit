# ADR-0033: What is kept after people leave, and who may read private talk

**Status:** Accepted · **Date:** 2026-12-08 · **RFC:** [data model](../rfcs/2026-12-data-model.md#also-decided) · **Implementation:** points 1 and 2 built (`0145`), 3 and 4 in the database (`0181`, [ADR-0054](./0054-private-talk-is-closed-in-one-place.md))

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target · **Last verified:** 2026-12-08

## Context

A workspace is a record of its work. People still need to be able to
leave, delete their account and talk privately.

## Decision

1. Content stays with the workspace, under the person's name and photo,
   after they leave or delete their account. A person may ask for the name
   and photo to be removed.
2. Account deletion has a 30-day grace period; signing in cancels it.
   After it, the same email starts a new person.
3. Owners and admins cannot read private channels or DMs they are not in,
   including through exports.
4. Agents need a separate permission for DMs, off by default.
5. The basis is stated in the terms and privacy pages, not resting on
   consent. **A legal check is required before release.**

## Consequences

- **Good:** history stays whole; a reused email address inherits nothing.
- **Bad:** more personal data is kept, so the pages must say so plainly.
  Orbit is not end-to-end encrypted: whoever runs the database can read.
- **Rules out:** reconnecting a deleted account by email; owner export of
  private talk without a new decision.

## Verification

pgTAP for the read rules and the grace period; the privacy page matches
points 1 to 3.
