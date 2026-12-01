# How Orbit is planned, assessed, documented, and built

**Type:** Process
**Status:** Proposed (adopt by merging; supersedes the ad-hoc flow)
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Review trigger:** a phase completes, or the process gets in the way twice
**Purpose:** One model that takes any idea from "noticed" to "shipped and verified", so humans and agents can follow the plan without re-deriving it.

The plan itself lives on the **Orbit** board (Flowdeck workspace). This
document is the operating manual for that board and for the docs that back
it. The evidence behind the first round of cards is in
[`audit-2026-12-01.md`](./audit-2026-12-01.md).

---

## 1. The four truths and where each lives

Most of the current doc pain comes from mixing these. Every page must say
which one it is.

| Truth             | Question it answers                               | Lives in                                              | Changes how                                    |
| ----------------- | ------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------- |
| **Plan**          | What are we doing, in what order, and is it done? | Orbit board (cards)                                   | Moving or resolving cards                      |
| **Current state** | How does the system work _today_?                 | `docs/architecture/current/`, layer docs, runbooks    | Same PR as the code change                     |
| **Target state**  | Where are we taking it and why?                   | `docs/architecture/target.md` + ADRs                  | A new ADR, never a silent edit                 |
| **Evidence**      | What did we learn?                                | `docs/research/` (dated, frozen), audits, postmortems | Never edited after acceptance, only superseded |

Rule: **a sentence that describes the target must never be written in the
present tense in a current-state doc.** Most of today's architecture and
layer docs describe the target ("one board + one workspace topic per
viewer", "web server fns call the same per-op functions") as if it were
current. The audit lists each case.

## 2. Doc taxonomy (proposed layout)

```
docs/
  README.md                  map only
  product/
    vision.md                who it's for, the promise, the north star
    roadmap.md               generated summary of the board's phases (not hand-maintained)
    features/<feature>.md    one living spec per shipped feature (behavior, limits, MCP surface)
  architecture/
    current/                 how it works today (layers, data flow, sequence diagrams)
    target.md                where we are going; links to ADRs; phase status table
  decisions/
    0001-<slug>.md           one ADR per file (MADR format), status: proposed|accepted|superseded
  rfcs/
    YYYY-MM-<slug>.md        design proposals for anything L/XL or cross-layer
  guides/                    how-tos: add an entity, add an MCP op, add a route, add a flag
  runbooks/                  deploy, rollback, rotate secrets, restore backup, incident
  standards/                 design system, performance rules, security rules, a11y, content, brand
  research/                  dated, frozen research; status Accepted|Superseded
  postmortems/               YYYY-MM-DD-<slug>.md, blameless
  process/                   this folder: the model + templates
```

Diátaxis split: _guides_ teach a task, _standards_ state rules, _architecture_
explains, _runbooks_ operate. A doc that does two of these gets split.

### Doc rules

1. **Metadata header** on every doc: Type, Status, Owner, Created,
   Last _verified_ (not "reviewed"), Describes (`current` | `target` | `evidence`).
2. **Last verified means checked against code.** A bulk restamp is not
   verification. CI flags docs not verified in 90 days.
3. **Every claim about the code cites a path.** If the path stops
   existing, the link checker fails the PR.
4. **One owner per topic.** The same rule in two places (e.g. AGENTS.md
   and CONTRIBUTING.md on merge method) is a contradiction waiting to
   happen. Keep it in one place and link to it.
5. **Agents read AGENTS.md first**, so AGENTS.md is short: stack, commands,
   hard rules, and links. Long primers move to `guides/`.
6. **Research is frozen.** It records what was true when written. Acting on
   it produces an ADR or a standard, not edits to the research.
7. **Brand/legal/marketing docs are product docs**, not engineering
   docs. They go under `product/` and `standards/content.md`, and they don't
   sit in the engineering reading order.

## 3. The lifecycle of a card

```
Inbox → Shaped → Assessed → Ready → In progress → In review → Verified → Done
```

The board uses **phase lists** (P0…P9) for the roadmap view, plus three
working lists: **Now**, **In review**, **Done**. A card's _state_ within its
phase is carried by these working lists and by its checklist (below), so the
phase never gets lost.

| Stage           | Exit criteria (Definition of …)                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Inbox**       | Anything noticed. Title + one line. No triage needed to capture.                                                                                           |
| **Shaped**      | Description follows the card template (§5). Problem and evidence are written. Size estimated.                                                              |
| **Assessed**    | The assessment (§4) is filled in. Risks named. Dependencies linked as card refs.                                                                           |
| **Ready**       | _Definition of Ready:_ acceptance criteria are testable; dependencies are Done; for L/XL, the RFC is accepted; for UI, there's a design in the playground. |
| **In progress** | One branch per card. Draft PR opened early.                                                                                                                |
| **In review**   | PR open, `pr-prep` checklist done, change-explanation comment posted.                                                                                      |
| **Verified**    | _Definition of Done:_ acceptance criteria demonstrated on preview (video/test), docs updated in the same PR, telemetry visible, no budget regressions.     |
| **Done**        | Shipped to production. Card resolved (never deleted).                                                                                                      |

WIP limit: **2 cards In progress** for a solo maintainer; agents may take a
third if it's isolated.

## 4. Assessment before development

Every card S or larger gets this filled in before work starts (template:
[`templates/assessment.md`](./templates/assessment.md)). It is the
"assessment before development" step: ten questions, each answered in a
line or marked N/A with a reason.

1. **User outcome:** what does a user notice, in one sentence?
2. **Layer(s):** L0–L5, from [the layer contracts](../layers/). Cross-layer work means an RFC.
3. **Data and security:** new tables or columns? RLS policy? Workspace/agent scope (can an MCP token scoped to workspace A see or change anything in B)?
4. **Performance budget:** which perf mark, what budget, how many round-trips (Worker → Supabase) on the hot path?
5. **Network states:** behaviour when offline, on a slow connection, and on reconnect (see §7).
6. **Failure states:** what fails, where the error shows, and how the user recovers (see §8).
7. **Agent surface:** MCP tool changes, tool description changes, skill/doc changes.
8. **Telemetry:** which event (taxonomy name), and which question it answers.
9. **Rollout:** flag? migration order? backfill? rollback plan, including for the database.
10. **Size and risk:** XS (<1h) · S (<½d) · M (1–2d) · L (≤1wk, needs RFC) · XL (split it). Risk: low/med/high, with the reason.

Scoring for prioritisation (written in the card's _Assessment_ section):
`priority = (user impact × reach) ÷ effort`, adjusted by risk. Then map it
to the board's priority field:

| Priority   | Meaning                                                                    |
| ---------- | -------------------------------------------------------------------------- |
| **urgent** | Security/data-loss, or blocks most other cards                             |
| **high**   | Core-loop quality (speed, correctness, sign-in) or a phase's critical path |
| **medium** | Clear value, not blocking                                                  |
| **low**    | Nice to have, polish, exploration                                          |

## 5. Card template

Every card description uses these headings (template:
[`templates/card.md`](./templates/card.md)):

```
## Problem
## Evidence           (file:line, metric, screenshot, linked card)
## Proposal
## Acceptance criteria  (checkboxes, each testable)
## Assessment         (size, risk, layers, security/scope, perf, offline, errors, MCP, telemetry)
## Dependencies       (card refs)
## Docs impact        (which docs change in the same PR)
## Out of scope
```

Tags carry two things: **kind** (one) and **area** (one or two). Tags are
workspace-wide and can't be deleted, so the vocabulary stays small and
existing tags are reused.

- Kind: `bug`, `feature-request`, `chore`, `research`, `epic`
- Area: `docs`, `process`, `safety` (security & isolation), `auth`, `agent-harness` (MCP & agents), `performance`, `offline`, `errors`, `ci-cd`, `testing`, `data`, `design-system`, `ui`, `bad-ux`, `seo`, `content`, `sprints`, `observability`, `brand-legal`, `pwa`, `dx`
- Phase is **not** a tag. Card titles start with the phase code (`[P3] …`),
  so the phase survives a card moving to Now / In review / Done.
- **Epics:** each phase has one `epic` card at the top of its list. It holds
  the phase goal, exit criteria and the ordered list of child cards.

## 6. RFCs and ADRs

- **RFC** (template [`templates/rfc.md`](./templates/rfc.md)) for anything L/XL,
  any new table, any new realtime topic, any new MCP capability class, and
  the redesign's information architecture. Status: Draft → Review → Accepted/Rejected.
- **ADR** (template [`templates/adr.md`](./templates/adr.md)) records the decision an
  RFC reached. One file per ADR. The current `adr.md` gets split into
  `decisions/0001…0017`, and amendments become new ADRs that supersede old ones.
- An ADR describes a _decision_. Whether it's _implemented_ is tracked on
  the board and shown in `architecture/target.md`'s phase table, which has a
  Status column: `not started | partial | done (verified YYYY-MM-DD)`.

## 7. Network-state contract (applies to every feature)

Each feature's assessment states its behaviour in all five states:

| State                     | Expected behaviour                                                                                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Online, fast**          | Optimistic. No spinner on a warm open.                                                                                                                                              |
| **Online, slow (lie-fi)** | Paint from cache immediately. Navigations time out to the cached shell after ~3s. Writes queue and show "Saving…" only after 1s.                                                    |
| **Offline**               | Reads from cache, writes queue in a **persistent** outbox (IndexedDB), banner shows "Offline — N changes will sync". Actions that can't work offline are disabled, with the reason. |
| **Reconnecting**          | Drain the outbox in order. Conflicts resolve server-side; a rejected op shows a specific, actionable toast.                                                                         |
| **Session expired**       | Keep the queued writes. Prompt sign-in in place, return to the same URL, then drain.                                                                                                |

## 8. Failure-state contract

- **Every panel is its own error boundary** (`<Errored>`): if a panel fails,
  only that panel shows "Couldn't load X · Retry", and the rest keeps working.
- **Route-level boundary** shows a branded error page with Retry, Go back,
  and Report. It never shows a white screen or a raw stack.
- **Status pages:** 401 (sign in and return), 403 (no access, request access),
  404, 410 (resolved/removed), 429, 500, 503 (maintenance), offline. All
  branded, all with a next action.
- **Mutation failures** name _what_ failed ("Couldn't move 'Fix login' to
  Done — you no longer have edit access"), offer Retry or Undo, and are
  reported to telemetry with the op kind.
- **Error copy** comes from one catalogue (`standards/errors.md` plus a typed map
  in code). Raw provider messages never reach users.

## 9. Engineering practices (summary; each has a standard doc)

- **Trunk-ish flow:** `feat|fix|chore|docs/<card-number>-<slug>` → PR to `preview` → release PR to `main`.
- **Conventional commits** with the card number: `fix(auth): return to MCP consent after sign-in (#123)`.
- **The gate is the gate:** `pnpm preflight` must be exactly what CI runs
  (today it isn't: format, knip, build, deno check and DB tests are missing from it).
- **Tests by layer:** pgTAP for RLS and per-op functions; Vitest for fold/sync/
  store; Playwright for journeys; MCP contract tests against a local stack.
- **Budgets in CI:** bundle size per route, Lighthouse CI on public pages,
  and perf marks from Playwright runs compared to the budgets.
- **Release safety:** migrations are expand → migrate → contract; every
  release has a written rollback (code revert ≠ schema revert).

## 10. How agents use this

- Start from the card. The card's _Dependencies_ and _Docs impact_ are the reading list.
- Never start a card that isn't **Ready**. If it isn't, shape or assess it and
  post the result as a comment.
- Close the loop: link the PR in a card comment, and move the card when the
  Definition of Done is met.
