# ADR-0041: Older tabs keep saving after a release

**Status:** Accepted · **Date:** 2026-12-28 · **Implementation:** done (verified 2026-12-28)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-28

## Context

The framework gives each build a random number, sends it with every write, and
refuses a write from another build. So every deploy broke saving in every open
tab until it reloaded, also when nothing about that write had changed. A reload
cannot happen at once either: the person may be in the middle of typing.

A server function's address is its name and its file (`writeStatus-28a8ecf8`).
An older tab can reach the same function or none, never a different one.

## Decision

- **Orbit drops the build number from incoming writes** (`src/server/any-build.ts`),
  so a write from an older tab is accepted.
- **A server function stays compatible with the previous release:** new arguments
  are optional, and their meaning does not change. A change that breaks this
  gets a new name. The old one then answers "not found" and nothing is saved.
- **Such an answer tells the person to reload.**

## Consequences (good, bad, and what this rules out)

- A deploy no longer interrupts anyone.
- Compatibility is now for the author and the reviewer to watch. Every function
  must check its arguments anyway, because anybody can call it.

## Verification (how we'll know it's implemented: test, metric, query)

`src/server/any-build.test.ts`. By hand: a write with another build's number is
accepted by a built server.
