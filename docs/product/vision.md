# Product vision

**Type:** Product
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2027-01-01
**Describes:** current (sections 1–4) · target (section 5)
**Purpose:** Who Orbit is for, what it promises, how success is measured, and what it deliberately isn't. This is the product truth that feature specs and roadmap cards trace back to.

Sources: [brand-guidelines.md](brand-guidelines.md) §1–4 (audience,
promise, claim discipline) and [data-playbook.md](data-playbook.md)
(North Star, measurement rules). This page restates them as product
decisions. Where they disagree, the brand guide owns wording and the
playbook owns measurement.

---

## 1. Who it's for

**Working hypothesis, not a validated segment** (brand-guidelines §2):
technically fluent small teams and individual builders who already use
AI coding or work agents and need one place to coordinate the work those
agents touch.

- developers and technical founders doing agent-assisted work
- small product and engineering teams splitting tasks between people
  and agents
- builders who want their agent working from shared, structured task
  context rather than isolated prompts

Not yet: enterprise buyers, large organisations, regulated industries.
Nothing in the product today (single-region free-tier backend, no SSO, no
audit export, no SLA) supports them, and no copy should suggest it does.

## 2. The problem

Work is split three ways: the task board, the conversation about the
task, and the AI tool doing part of it. People repeat instructions,
lose track of changes, and can't see what an agent did or on whose
authority.

## 3. The promise

> **One shared place for the work, the conversation, and the agents
> helping with it.** (brand-guidelines §3)

What makes the promise true today, by capability (each links to its
spec):

| Promise element        | Shipped as                                                                                                                                                                                                                                                       |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The work               | [boards](./features/boards-and-access.md), [lists](./features/lists.md), [cards](./features/cards.md), [tags](./features/tags.md), [assignees](./features/assignees.md)                                                                                          |
| The conversation       | [board chat](./features/board-chat.md), [direct messages and channels](./features/conversations.md), [card comments](./features/card-comments.md), [files](./features/files-and-links.md), [mentions](./features/mentions-and-access-requests.md), notifications |
| The agents             | an MCP server with per-workspace, per-action permissions that the person chooses on a consent page. Agents act **as that person**, under the same database rules                                                                                                 |
| Visible activity       | one event log per board. Every card has a timeline, and agent-made rows are marked                                                                                                                                                                               |
| Consistent permissions | row-level security is the only gate, and the web app and MCP both pass through it                                                                                                                                                                                |

Trust is part of the promise. An agent can never do more than the person
who connected it, and can do less (per-workspace, per-action grants).
Its actions show as agent-made in the same timeline. The brand guide
forbids "autonomous teammate" language, and the product backs that up:
agents only act through a person's token.

## 4. How we measure it

**North Star** (data-playbook → The North Star and its inputs):

> **Weekly active users who performed a collaborative action**: created
> or moved a card, sent a chat message, or acted through the MCP server.

Inputs we can move: boards created, teammates invited, invite acceptance
rate. Stable-core events in code today (`src/lib/telemetry.ts`):
`card_created`, `card_completed` (fired on resolve), `chat_message_sent`,
`teammate_invited`, plus `mcp_tool_call` from the MCP server. The
measurement rules (per-user ratios, no vanity counts, no PII, no event
without a question) are in the playbook.

## 5. Principles that shape features

These are decisions, each recorded in an ADR or a migration. Feature
work follows them unless a new ADR supersedes one.

1. **Nothing important is ever silently lost (the time capsule).**
   Cards are resolved, never deleted (`0059`). Tags can't be deleted
   (`0067`). Chat and comment deletes leave tombstones (`0057`). Boards
   holding cards need an explicit purge.
2. **One-frame consistency.** A one-row change updates every surface in
   one frame, with no refetch (the canonical test, AGENTS.md).
3. **Optimistic and offline-tolerant.** Edits apply instantly and sync
   behind the user. With no connection the app is read only (ADR-0026); a
   change already on its way is queued on the device and sent on reconnect.
4. **Agents are first-class but bounded.** Every web capability is
   meant to have an MCP tool, scoped by the person's own consent.
5. **$0 to run.** Free tiers only (Supabase, Cloudflare, PostHog). This
   limits concurrency (ADR-10 estimates ~25–30 concurrent viewers per
   project) and rules out paid add-ons (PostHog Group Analytics, Supabase
   PITR).

## 6. Non-goals

Orbit is **not**:

- **Another general-purpose Kanban tool competing on features.** No
  Gantt, time tracking, sprints, custom fields, or automations unless the
  shared people-plus-agents context needs them.
- **An AI that manages your team.** Orbit hosts no model and runs no
  agent. Agents are the user's own MCP clients.
- **A document or wiki tool.** Descriptions, comments, and chat are
  markdown with mentions, not pages.
- **An integration hub.** MCP is the one integration surface. There are
  no Slack/Jira/GitHub sync connectors.
- **A real-time co-editor.** No CRDTs or character-level co-editing
  (ADR decisions in [decisions/README.md](../decisions/README.md)). Last write wins per field, and
  the server echo is the truth.
- **Enterprise-ready today.** No SSO/SAML, no audit export, no data
  residency, no uptime commitment.

## 7. Claim discipline

Every public claim about Orbit has to be true of the shipped product
(brand-guidelines §3 → Claim discipline). The feature specs in
`features/` are the checklist: if a claim isn't backed by a spec's
"What it does", it doesn't go on a page. Each spec's "Known gaps" lists
what must **not** be claimed yet.
