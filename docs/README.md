# Orbit documentation

The map, not the content. Metadata on every doc follows
[documentation-and-research-guidelines.md](./documentation-and-research-guidelines.md)
(type, status, owner, review trigger). Read top to bottom within a group.

## Start here

- [Architecture](./architecture.md) — the locked system contract; read before anything structural
- [Contributing](../CONTRIBUTING.md) — workflow, commits, PR rules
- [Development setup](./dev-setup.md) — local stack and MCP connections
- [AGENTS.md](../AGENTS.md) — the agent guide (card-first workflow, hard rules, reading order)
- [Solid 2.0 primer](./guides/solid-2.md) — the Solid 2.0 rules every component follows

## Guides (how to do a task)

- [Add an entity](./guides/add-an-entity.md) — migration, RLS, events, realtime, client store
- [Add a mutation or an MCP op](./guides/add-a-mutation-or-mcp-op.md) — the per-op function, grants, dispatcher, web and MCP callers
- [Add a realtime event](./guides/add-a-realtime-event.md) — from a database change to every open screen
- [Add a route or a panel](./guides/add-a-route-or-panel.md) — file routes, data wiring, sign-in, service worker lists
- [Add a feature flag](./guides/add-a-feature-flag.md) — register, read, test, retire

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

- [Product vision](./product/vision.md) — who Orbit is for, the promise, what it isn't
- [Feature specs](./product/features/) — one living spec per shipped feature
- [Brand guidelines](./brand-guidelines.md) — the brand source of truth
- [Content & discovery guidelines](./content-and-discovery-guidelines.md) — the editorial operating guide
- [Documentation & research guidelines](./documentation-and-research-guidelines.md) — this repo's doc standard

## Operations

- [CI/CD](./ci-cd.md) — branch model, environments, deploy matrix
- Runbooks: [Rollback](./runbooks/rollback.md) · [Backup & restore](./runbooks/backup-restore.md) · [Rotate secrets](./runbooks/rotate-secrets.md) · [Incident response](./runbooks/incident.md)
- [Observability](./observability.md) — event taxonomy and the free-tier budget
- [Data playbook](./data-playbook.md) — how telemetry becomes decisions
- [PostHog](./posthog.md) — settings, environments, flag governance
- [Performance architecture](./performance.md) — why the app was slow, what fixes it
