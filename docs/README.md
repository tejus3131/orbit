# Orbit documentation

The map, not the content. Metadata on every doc follows
[documentation-and-research-guidelines.md](./documentation-and-research-guidelines.md)
(type, status, owner, review trigger). Read top to bottom within a group.

## Start here

- [Architecture](./architecture.md) — the locked system contract; read before anything structural
- [Contributing](../CONTRIBUTING.md) — workflow, commits, PR rules
- [Development setup](./dev-setup.md) — local stack and MCP connections
- [AGENTS.md](../AGENTS.md) — the agent guide (init sequence, hard rules)

## System contracts

- [Layer contracts](./layers/) — L0 database → L5 views; what each layer owns and may not do
- [Performance rules](./performance-rules.md) — the checklist before any new data stream or UI work
- [Design system](./design-system.md) — the frozen token layer (ADR-16)
- [UI data wiring](./ui-data.md) — how a view reads the store and stays live
- [Security headers](./standards/security.md) — every header, its value, and the CSP rollout plan

## Decisions and plans

- [ADRs](./adr.md) — every locked decision: context → decision → consequences
- [PWA, SEO & Brand plan](./pwa-seo-brand-plan.md) — the phased implementation contract
- [Feature flags & UI playground](./feature-flags-and-ui-playground.md) — the flag and playground contract
- [Design playground](./design-playground.md) — how the open design axes resolve
- [Design findings](./design-findings.md) — the adopt/adapt/skip filter over research

## Research

All in [research/](./research/), each with status and review trigger:

- [SEO](./research/seo.md) · [PWA & offline](./research/pwa-and-offline.md) · [Brand & legal](./research/brand-and-legal.md) · [Legal compliance](./research/legal-compliance.md) · [Kanban UX](./research/kanban-board-ux.md) · [UX mechanisms](./research/ux-ease-notion-canva.md)

## Product and public content

- [Brand guidelines](./brand-guidelines.md) — the brand source of truth
- [Content & discovery guidelines](./content-and-discovery-guidelines.md) — the editorial operating guide
- [Documentation & research guidelines](./documentation-and-research-guidelines.md) — this repo's doc standard

## Operations

- [CI/CD](./ci-cd.md) — branch model, environments, deploy matrix
- [Observability](./observability.md) — event taxonomy and the free-tier budget
- [Data playbook](./data-playbook.md) — how telemetry becomes decisions
- [PostHog](./posthog.md) — settings, environments, flag governance
- [Performance architecture](./performance.md) — why the app was slow, what fixes it
