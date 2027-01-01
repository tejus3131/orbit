# Orbit documentation standard

**Type:** Standard  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-29  
**Last verified:** 2026-12-02  
**Describes:** current  
**Review trigger:** the docs tree, the metadata fields, or the docs CI checks change  
**Purpose:** The one standard for where a doc lives, what its header says, and how it is written, verified, and retired.

This is the only documentation standard in the repo. The process manual
([`docs/process/README.md`](../process/README.md)) says _when_ docs change
in the card lifecycle; this page says _what_ a doc must be. If the two ever
disagree, this page wins and the other gets fixed in the same PR.

---

## 1. What every doc must answer

1. **What is this doc for?** (`Purpose`)
2. **Is it the current answer, the target, or evidence?** (`Describes`)
3. **When was it last checked against the code?** (`Last verified`)
4. **Who keeps it accurate?** (`Owner`)

A doc that can't answer these is a maintenance issue even if the code
still works.

## 2. The tree

```
docs/
  README.md              the map, and only the map
  product/               what Orbit is and does
    vision.md            who it's for, the promise, the north star
    features/            one living spec per shipped feature
    plans/               phased implementation plans (target state)
    brand, content, data playbook, design findings
  architecture/          how the system works, and where it is going
    overview.md          Part 1 current · Part 2 target · Part 3 phase status
    layers/              per-layer contracts, L0 database → L5 views
    ui-data.md           how a view reads the store
    performance.md       the performance architecture
  decisions/             one ADR per file; README.md is the index
  standards/             rules: this standard, accessibility, design
                         system, design playground, flags, performance
                         rules, security
  guides/                how-tos: add an entity, an op, a route, a flag
  runbooks/              operate it: CI/CD, dev setup, PostHog,
                         observability, rollback, restore, incident, secrets
  research/              dated, frozen evidence
  process/               the card lifecycle, the audit, the templates
```

Proposals for L/XL work are `rfcs/YYYY-MM-<slug>.md`. Planned but not yet
created (create on first use): `postmortems/YYYY-MM-DD-<slug>.md`. Both come
from [`process/templates/`](../process/templates/).

**Which folder?** The [Diátaxis](https://diataxis.fr/) split: _guides_ teach
a task, _standards_ state rules, _architecture_ explains, _runbooks_
operate, _research_ records evidence, _product_ says what users get. A doc
that does two of these gets split. Brand, legal, and marketing docs are
product docs; they stay out of the engineering reading order.

Every active doc is linked from [`docs/README.md`](../README.md) or from a
canonical parent doc. No orphans.

## 3. The metadata header

Immediately below the `#` title, before the first `##` heading:

```markdown
**Type:** Architecture | Standard | Guide | Runbook | Decision | Feature spec | Plan | Research | Process | Evidence  
**Status:** Draft | Proposed | Active | Live | Accepted | Superseded | Archived  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** YYYY-MM-DD  
**Last verified:** YYYY-MM-DD | unverified  
**Describes:** current | target | evidence (optionally a short qualifier)  
**Review trigger:** the event that makes this doc suspect  
**Purpose:** One sentence: what the reader uses this doc to do.
```

One field per line (two trailing spaces for the line break) or several
fields on one line separated by `·` (the ADR and feature-spec style). Both
parse. No YAML frontmatter: the header must read well on GitHub.

**Required:** Type, Status, Owner, Created, Last verified, Describes.
ADRs may use `Date` for `Created` (MADR style). `docs/README.md` and other
`README.md` index files, and `process/templates/`, are exempt.

### Field rules

- **Owner** is the person responsible for accuracy, not the original
  writer. When ownership moves, the new owner records themselves the same
  way. Git records contributors; no "updated by" logs.
- **Last verified means checked against the code**, not "reviewed" and not
  "edited". A bulk restamp, a link fix, or a typo fix is not verification.
  If nobody has checked, the value is `unverified`. Set a date only when
  you checked the doc's claims against the code (or, for product docs,
  the shipped product) on that date, and say what you checked in the
  commit message.
- **Describes** is one of the four truths in
  [process §1](../process/README.md#1-the-four-truths-and-where-each-lives):
  `current` (how it works today), `target` (where it is going), or
  `evidence` (what we learned). A doc that holds both current and target
  keeps them in separate, labelled parts (as
  [`architecture/overview.md`](../architecture/overview.md) does).
  **A sentence describing the target is never written in the present tense
  in a current-state doc.**
- **Status:** `Draft` (not authoritative), `Proposed` (awaiting a
  decision), `Active` (the current reference), `Live` (a feature spec for a
  shipped feature), `Accepted` (an ADR, or frozen evidence: research,
  audits, postmortems), `Superseded` (link the successor), `Archived` (kept
  for history; not current behaviour).
- Dates are ISO `YYYY-MM-DD`. A legacy `Last reviewed` line may stay as
  history; it carries no verification signal.

## 4. Doc rules

1. **Every claim about the code cites a path** (`src/lib/sync/engine.ts`,
   `supabase/migrations/0032_board_revisions.sql`). If the path stops
   existing, the docs check fails the PR (§8). A path in another repo goes right
   after its URL; a path a plan proposes is marked `` `path` (new) ``.
2. **One owner per topic.** The same rule in two places is a contradiction
   waiting to happen: keep it in one place and link to it. If two docs
   disagree, fix the conflict in the same PR and say which one is canonical.
3. **Docs change in the same PR as the code they describe**, when the doc
   is part of the contract or needed to use the feature. A workflow change
   updates [`runbooks/ci-cd.md`](../runbooks/ci-cd.md) in the same commit.
4. **Research is frozen.** It records what was true when written. Acting
   on it produces an ADR, a standard, or a plan, never edits to the
   research. A research doc is `Accepted` once written and `Superseded`
   when a newer one replaces it.
5. **ADRs are never silently rewritten.** Amendments are new ADRs that
   supersede old ones ([`decisions/README.md`](../decisions/README.md)).
6. **AGENTS.md stays short**: stack, commands, hard rules, links. Long
   primers move to `guides/`.
7. **Relative links** for anything in the repo; absolute canonical URLs for
   external sources. Lowercase kebab-case filenames.
8. **No version counters or change logs** in docs; Git is the history.

### Ownership map

| Topic                                     | Canonical doc                                                                                                                                                    |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| System invariants, current vs target      | [`architecture/overview.md`](../architecture/overview.md)                                                                                                        |
| Layer responsibilities                    | [`architecture/layers/`](../architecture/layers/)                                                                                                                |
| Decisions and their implementation        | [`decisions/`](../decisions/README.md)                                                                                                                           |
| Landmarks and accessibility               | [`standards/accessibility.md`](./accessibility.md)                                                                                                               |
| Visual token values (ADR-16)              | [`standards/design-system.md`](./design-system.md)                                                                                                               |
| Branch model, workflows, merge methods    | [`runbooks/ci-cd.md`](../runbooks/ci-cd.md)                                                                                                                      |
| Event taxonomy and telemetry budget       | [`runbooks/observability.md`](../runbooks/observability.md)                                                                                                      |
| Card lifecycle, Definitions of Ready/Done | [`process/README.md`](../process/README.md)                                                                                                                      |
| Public wording and brand facts            | [`product/brand-guidelines.md`](../product/brand-guidelines.md), [`product/content-and-discovery-guidelines.md`](../product/content-and-discovery-guidelines.md) |
| Feature behaviour                         | [`product/features/`](../product/features/)                                                                                                                      |

Source code and tests remain the final evidence of runtime behaviour. Docs
explain and constrain it, but never silently override what the code does.

## 5. Structure by type

Use the [process templates](../process/templates/) for ADRs, RFCs, feature
specs, assessments, postmortems, and cards. For the other types:

- **Architecture / standard:** purpose and scope → the rule or model →
  responsibilities and boundaries → allowed / prohibited → examples or the
  canonical test → failure modes → related decisions and code. Present
  tense, specific, testable.
- **Guide:** what you will do → before you start → steps → verify it
  worked → troubleshooting → related guides. Prerequisites before steps.
- **Runbook:** when to use it → preconditions → steps (copy-pasteable) →
  verification → rollback → escalation.
- **Plan:** goal and non-goals → current baseline → decisions and
  dependencies → deliverables → sequence → risks → acceptance evidence →
  rollout/rollback. Plans describe future work: once done, link the
  evidence and mark the plan `Superseded` or `Archived`.
- **Research:** question and decision context → scope → summary of
  findings (answer first) → method and sources → evidence → analysis and
  trade-offs → recommendations → gaps and confidence → implications for
  Orbit → revisit when → sources.

## 6. Research quality

1. **Frame the question**: the decision or uncertainty it resolves. No
   open-ended "research SEO".
2. **Set boundaries**: product/version, audience, jurisdiction, date range.
3. **Primary sources first**: official docs, standards, source code,
   original papers, direct product tests. Secondary sources find context;
   they don't carry important claims alone.
4. **Record evidence as you go**: the exact source per claim; for tested
   behaviour, the environment, steps, and date.
5. **Separate evidence from interpretation**: "The documentation states…"
   vs "For Orbit, this suggests…".
6. **Compare alternatives**, including why rejected ones were rejected.
7. **State uncertainty**: missing data, disagreement, confidence.
8. **End with a usable recommendation** and the event that should trigger
   another look.

**Citations:** cite close to the claim, link the specific page (not a
search), date fast-moving sources, never cite a source for a claim it
doesn't support, and never use a citation as proof that Orbit implements
something. For internal baselines, record the branch/ref and date.

**Evidence labels**, when they help: _verified in code_ (named ref),
_primary-source fact_, _observed_ (with context and sample limits),
_inference_ (with the reasoning), _hypothesis_, _unknown_.

## 7. Verification and staleness

A doc whose **Last verified** is `unverified` or older than 90 days is
stale. Frozen evidence (`Describes: evidence`) is exempt: it records the
past. The weekly `docs-staleness` workflow lists stale docs in its job
summary (`pnpm docs:stale` locally; see
[`runbooks/ci-cd.md`](../runbooks/ci-cd.md#w5--docs-staleness-cron-weekly-workflow_dispatch)).

To verify a doc:

1. check its claims against the code, product behaviour, and linked sources;
2. fix what is wrong, including stale paths and contradictions;
3. set **Last verified** to today and say what you checked in the commit;
4. if it no longer governs anything, mark it `Superseded` (link the
   successor) or `Archived`.

| Doc type                                  | Re-verify                                | Immediately when                                     |
| ----------------------------------------- | ---------------------------------------- | ---------------------------------------------------- |
| Architecture, layers, standards, security | every 90 days                            | code, schema, or deployment behaviour changes        |
| Runbooks and guides                       | every 90 days                            | a release, UI, API, credential, or incident change   |
| Feature specs                             | every 90 days                            | the feature's behaviour changes                      |
| Plans                                     | at each milestone                        | a dependency, assumption, or gate changes            |
| ADRs                                      | when a proposal conflicts with one       | a new decision supersedes or amends it               |
| Brand and editorial                       | every 6–12 months                        | positioning, audience, or visual identity changes    |
| Research                                  | never edited; superseded by new research | the platform, policy, or dependency it studied moves |

## 8. Checks

`pnpm docs:check` (`scripts/check-docs.mjs`; part of `pnpm preflight` and
the `docs` job in CI) runs three offline checks:

- **metadata**: every doc under `docs/` (except `README.md` index files
  and `process/templates/`) has the required fields (§3), `Describes`
  starts with `current`, `target`, or `evidence`, and `Last verified` is a
  date or `unverified`;
- **links**: every relative link in every Markdown file in the repo
  resolves, and so does its `#anchor` (GitHub's heading slugs);
- **citations**: every backticked `src/…`, `supabase/…`, `scripts/…`,
  `.github/…`, or `docs/…` path in Markdown exists. Globs and
  placeholders (`*`, `<id>`, `…`) are skipped, and so are the two marked
  exceptions in §4 rule 1.

## 9. Pull request checklist (docs)

- [ ] The header has every required field, and **Last verified** is only
      a date if you checked against the code.
- [ ] Status matches the doc's level of approval.
- [ ] Current, target, and evidence are distinguishable.
- [ ] Claims about code cite a path.
- [ ] It links to the canonical source instead of duplicating it.
- [ ] `docs/README.md` (or a parent doc) links to any new doc.
- [ ] `pnpm docs:check` passes.

## 10. For agents

1. Read the canonical docs for the area first (architecture, the layer,
   the ADRs, the relevant plan or spec).
2. Search for an existing doc on the subject before creating one.
3. Inspect the code when a doc makes implementation claims; state the ref.
4. Never treat a research recommendation as a decision unless an ADR or
   the maintainer says so.
5. **Never invent** dates, owners, sources, metrics, or verification
   results. Unknown is `unverified` or an explicit open question.
6. Preserve ADR history; propose a superseding ADR instead.
7. In the handoff, say what changed, what you verified, and what needs
   maintainer judgment.
