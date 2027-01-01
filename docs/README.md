# Orbit documentation

The map, not the content. Each folder holds one kind of doc; every doc's
header says what it describes (current, target, or evidence) and when it
was last verified against the code. The rules are in
[the documentation standard](./standards/documentation.md).

## Start here

- [AGENTS.md](../AGENTS.md) — the agent guide: stack, commands, card-first workflow, hard rules, reading order
- [Contributing](../CONTRIBUTING.md) — workflow, commits, PR rules
- [Development setup](./runbooks/dev-setup.md) — local stack and MCP connections
- [Architecture overview](./architecture/overview.md) — the locked system contract; read before anything structural
- [Solid 2.0 primer](./guides/solid-2.md) — the Solid 2.0 rules every component follows
- [Process](./process/README.md) — how a card goes from idea to shipped and verified

## `product/` — what Orbit is and does

- [Vision](./product/vision.md) — who Orbit is for, the promise, what it isn't
- [Feature specs](./product/features/) — one living spec per shipped feature:
  - Work: [boards and access](./product/features/boards-and-access.md) · [lists](./product/features/lists.md) · [cards](./product/features/cards.md) · [assignees](./product/features/assignees.md) · [tags](./product/features/tags.md) · [timeline and events](./product/features/timeline-and-events.md)
  - Talk: [card comments](./product/features/card-comments.md) · [board chat](./product/features/board-chat.md) · [direct messages and channels](./product/features/conversations.md) · [files and links](./product/features/files-and-links.md) · [mentions and access requests](./product/features/mentions-and-access-requests.md) · [notifications and push](./product/features/notifications-and-push.md)
  - Around it: [home and navigation](./product/features/home-and-navigation.md) · [search](./product/features/search.md) · [workspaces and roles](./product/features/workspaces-and-roles.md) · [status](./product/features/status.md) · [offline and PWA](./product/features/offline-and-pwa.md) · [emails](./product/features/emails.md)
  - Getting in: [sign-in and passkeys](./product/features/sign-in-and-passkeys.md) · [welcome and consent](./product/features/welcome-and-consent.md) · [agent connections](./product/features/mcp-connections-and-permissions.md)
- [Redesign journeys](./product/journeys/README.md) — start here: layout, navigation, Home, history, leaving and every journey; proposed (card #165)
- [Brand guidelines](./product/brand-guidelines.md) — the brand source of truth
- [Content & discovery guidelines](./product/content-and-discovery-guidelines.md) — the editorial operating guide
- [Data playbook](./product/data-playbook.md) — how telemetry becomes product decisions
- [Design findings](./product/design-findings.md) — the adopt/adapt/skip filter over the research
- Plans: [PWA, SEO & brand plan](./product/plans/pwa-seo-brand-plan.md) — the phased implementation contract

## `architecture/` — how the system works, and where it is going

- [Overview](./architecture/overview.md) — Part 1 current, Part 2 target, Part 3 phase status
- [Layer contracts](./architecture/layers/) — [L0 database](./architecture/layers/l0-database.md) · [L1 transport](./architecture/layers/l1-transport.md) · [L2 store](./architecture/layers/l2-store.md) · [L3 sync](./architecture/layers/l3-sync.md) · [L4 domain](./architecture/layers/l4-domain.md) · [L5 views](./architecture/layers/l5-views.md)
- [UI data wiring](./architecture/ui-data.md) — how a view reads the store and stays live
- [Performance architecture](./architecture/performance.md) — why the app was slow, what fixes it
- [Performance baseline](./architecture/target.md) — the measured numbers, by environment (local stack vs preview)

## `decisions/` — architecture decision records

- [ADR index](./decisions/README.md) — every locked decision, its status, and how far the code implements it

## `rfcs/` — proposals and their outcomes

- [Offline model](./rfcs/2026-12-offline-model.md) — the capability matrix, conflict policy, queue semantics, and queued-data security for offline edits (card #143, accepted as ADR-0022)
- [Automations and sprints](./rfcs/2026-12-automations-and-sprints.md) — GitHub events move cards, cards start agents, and where sprints fit (in review)
- [Realtime transport v2](./rfcs/2026-12-realtime-transport-v2.md) — typed broadcast events on one board topic + one workspace topic per viewer (card #133); direction agreed, spike pending
- [Data model](./rfcs/2026-12-data-model.md) — people are teams of one, every conversation is a channel (cards #340, #341); accepted
- [Redesign implementation plan](./rfcs/2026-12-redesign-implementation-plan.md) — the order of the redesign and its one release (card #165); accepted
- [UI redesign foundations](./rfcs/2026-12-ui-redesign-foundations.md) — theme engine, tokens, and the technical foundations under the redesign journeys (card #165); proposed

## `standards/` — rules every change follows

- [Documentation](./standards/documentation.md) — the doc tree, metadata header, and doc rules
- [Accessibility](./standards/accessibility.md) — landmarks (one `<main>` per page), the a11y rules every route follows, and the automated axe gate
- [Agent security](./standards/agent-security.md) — the MCP threat model: assets, trust boundaries, STRIDE per surface, and the untrusted-content marking (ADR-29)
- [Design system](./standards/design-system.md) — the frozen token layer (ADR-16)
- [Design playground](./standards/design-playground.md) — where to try the design
- [Error catalogue](./standards/errors.md) — the typed failure codes every domain raise carries (DB → UI → MCP)
- [Feature flags & UI playground](./standards/feature-flags-and-ui-playground.md) — the flag and playground contract
- [Performance rules](./standards/performance-rules.md) — the checklist before any new data stream or UI work
- [Security headers](./standards/security.md) — every header, its value, and the CSP rollout plan

## `guides/` — how to do a task

- [Add an entity](./guides/add-an-entity.md) — migration, RLS, events, realtime, client store
- [Add a mutation or an MCP op](./guides/add-a-mutation-or-mcp-op.md) — the per-op function, grants, dispatcher, web and MCP callers
- [Add a realtime event](./guides/add-a-realtime-event.md) — from a database change to every open screen
- [Add a route or a panel](./guides/add-a-route-or-panel.md) — file routes, data wiring, sign-in, service worker lists
- [Add a feature flag](./guides/add-a-feature-flag.md) — register, read, test, retire
- [Write a database or end-to-end test](./guides/testing.md) — where the suites live, what the seed gives them
- [Write a reliable test](./guides/reliable-tests.md) — keep a red CI run meaning the code is wrong
- [Solid 2.0 primer](./guides/solid-2.md) — the rules that differ from React and Solid 1.x

## `runbooks/` — operating Orbit

- [Capacity ceilings](./runbooks/capacity.md) — every free-tier ceiling, what breaks when it is hit, and the escape hatch
- [CI/CD](./runbooks/ci-cd.md) — branch model, environments, workflows, deploy matrix
- [Development setup](./runbooks/dev-setup.md) — local stack, commands, MCP connections
- [Blog](./runbooks/blog.md) — what a post needs, and the next ones
- [Move the database to Mumbai](./runbooks/database-region-move.md) — a plan; nothing has moved
- [Observability](./runbooks/observability.md) — event taxonomy and the free-tier budget
- [PostHog](./runbooks/posthog.md) — settings, environments, flag governance
- [Hotfix](./runbooks/hotfix.md) · [Rollback](./runbooks/rollback.md) · [Backup & restore](./runbooks/backup-restore.md) · [Rotate secrets](./runbooks/rotate-secrets.md) · [Incident response](./runbooks/incident.md)

## `research/` — dated, frozen evidence

Accepted when written and never edited after; acting on research produces
an ADR, a standard, or a plan.

- [SEO](./research/seo.md) · [PWA & offline](./research/pwa-and-offline.md) · [Brand & legal](./research/brand-and-legal.md) · [Legal compliance](./research/legal-compliance.md) · [Kanban UX](./research/kanban-board-ux.md) · [UX mechanisms](./research/ux-ease-notion-canva.md) · [Redesign patterns](./research/redesign-ux-patterns.md)

## `process/` — how work is planned and built

- [Process manual](./process/README.md) — the card lifecycle, assessment, Definitions of Ready and Done
- [Audit 2026-12-01](./process/audit-2026-12-01.md) — the findings behind the first round of cards
- [Templates](./process/templates/) — card, assessment, RFC, ADR, feature spec, postmortem
