# Orbit Documentation and Research Guidelines

**Type:** Guide  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejugupta.dev>  
**Created:** 2026-11-29  
**Last reviewed:** 2026-11-29  
**Review trigger:** the documentation system or review cadence changes  
**Purpose:** The standard for planning, writing, reviewing, and retiring internal docs.

> A shared standard for planning, writing, reviewing, updating, and retiring Orbit’s internal project documentation and research. Follow it for new docs and when materially revising existing docs. It is written for maintainers, contributors, and AI agents.

**Related guides:** [Brand guidelines](./brand-guidelines.md), [Content and discovery guidelines](./content-and-discovery-guidelines.md)  
**Repository conventions:** [Contributing to Orbit](../CONTRIBUTING.md), [Architecture](./architecture.md), [ADRs](./adr.md)

---

## 1. Purpose

Orbit’s documentation should help a reader answer four questions quickly:

1. **What is this document for?**
2. **What is the current, authoritative answer?**
3. **What evidence or decision supports it?**
4. **Who owns keeping it accurate, and when should it be reviewed?**

The repository already contains strong architecture, layer contracts, decision records, design documentation, and research. This standard adds consistent metadata and lifecycle rules so those documents remain understandable as the project grows.

Documentation is part of the product and engineering system. A document that is obsolete, contradictory, or impossible to verify is a maintenance issue even if the code still works.

---

## 2. Core rules

- Keep one canonical home for each fact, policy, contract, or decision. Link to it instead of copying it into several files.
- Label whether a statement is a **verified current fact**, a **decision**, a **proposal**, a **hypothesis**, or a **planned implementation**.
- Every maintained document has a purpose, status, owner, creation date, last-reviewed date, and review trigger or next review date.
- Use Git history for line-by-line change history. Do not manually maintain an “updated 17 times by…” log.
- Research records evidence and reasoning; an ADR records a decision; a plan records intended work; implementation docs state what exists now. Do not make one document silently serve all four roles.
- When code or behavior changes, update the relevant doc in the same change when that doc is part of the contract or needed to use the feature.
- Do not keep stale instructions live without a warning and owner. Review, replace, archive, or remove them.
- Keep docs short enough to navigate, but complete enough for their intended reader. Do not split a file only to create more filenames.

---

## 3. Document types and where they belong

Use a type label from this table in the metadata block.

| Type                        | Purpose                                                                                   | Orbit examples                     | Typical location                                           |
| --------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------- |
| **Index**                   | Helps readers find the canonical docs and understand their order                          | Documentation map                  | `docs/README.md`                                           |
| **Architecture / contract** | States current system boundaries and invariants contributors must follow                  | Architecture and layer contracts   | `docs/architecture.md`, `docs/layers/`                     |
| **Decision record**         | Records a consequential choice, context, alternatives, and consequences                   | Locked decisions                   | `docs/adr.md` or `docs/adr/` if it later becomes too large |
| **Research**                | Records a question, sources, evidence, interpretation, and recommendations                | SEO, brand/legal, PWA research     | `docs/research/`                                           |
| **Implementation plan**     | Defines scope, deliverables, dependencies, gates, and acceptance evidence for future work | Phase plan                         | `docs/` or `docs/plans/` if plans multiply                 |
| **Runbook / procedure**     | Gives an operator reliable steps for a recurring or high-impact task                      | Deploy, restore, incident, release | `docs/runbooks/` when needed                               |
| **Product / user guide**    | Helps an end user complete a task or understand a capability                              | MCP setup, board guide             | Public docs site source or `docs/guides/`                  |
| **Editorial / brand guide** | Governs public voice, visual expression, content workflow, and claims                     | Brand and content standards        | `docs/` or `docs/editorial/` if more are added             |
| **Reference**               | Provides stable lookup information such as a glossary or event taxonomy                   | Event names, data dictionary       | `docs/` or near the relevant code                          |

### Keep the current structure; grow it deliberately

The current `docs/` folder already contains useful top-level technical docs and a `docs/research/` collection. Do not mass-move existing files solely to make the tree look tidy. First add a `docs/README.md` index with links grouped by purpose and recommended reading order. Add directories like `docs/plans/`, `docs/runbooks/`, or `docs/editorial/` only when a group has enough documents to benefit from a folder.

Keep user-facing guides distinct from internal architecture contracts even if both are Markdown. If the website publishes a subset of docs, make the publication boundary explicit and keep private, operational, or security-sensitive material out of public content.

---

## 4. Required metadata block

Use a small Markdown metadata block immediately below the title. Do not require YAML frontmatter unless the repository later adopts a tool that consumes it. This keeps docs readable on GitHub and avoids inventing a parser dependency.

```markdown
**Type:** Research | Architecture | Decision | Plan | Guide | Runbook | Reference  
**Status:** Draft | Proposed | Active | Superseded | Archived  
**Owner:** Role or current maintainer  
**Created:** YYYY-MM-DD  
**Last reviewed:** YYYY-MM-DD  
**Review trigger:** Event, release, policy change, or interval  
**Purpose:** One sentence describing what the reader uses this document to do.
```

### Metadata rules

- **Owner** means the person responsible for accuracy, not necessarily the original writer. The current owner is `Tejus Gupta <hello@tejugupta.dev>`; use that value in metadata blocks. When ownership of a doc moves to someone else, that person's name and email becomes the Owner value — every future maintainer or contributor records themselves the same way.
- Use a person’s name as **Author** only when authorship is meaningful, such as a public article or an explicitly attributed research report. Internal docs do not need an author field if Git already records contributors.
- **Last reviewed** changes only after someone checks the document against current evidence or implementation. A typo-only edit does not count as a review.
- **Review trigger** should be actionable, such as “after auth model changes,” “on MCP client release changes,” or “every six months.” If a calendar date is useful, add **Next review**.
- Keep metadata dates in ISO form (`YYYY-MM-DD`) and use one timezone if recording times.
- Do not hand-edit “updated by” history. Git commits provide that. Add a short **Change history** only when readers need to understand major revisions or transitions.

For a temporary draft, owner may be the current maintainer and status `Draft`. Before a document becomes a contract or is used to guide implementation, assign its owner and review trigger.

---

## 5. Status definitions

| Status         | Meaning                                               | Reader expectation                                        |
| -------------- | ----------------------------------------------------- | --------------------------------------------------------- |
| **Draft**      | Incomplete working material; not yet reviewed for use | Do not treat as authoritative                             |
| **Proposed**   | A recommendation awaiting a decision or approval      | Follow only if the proposal is explicitly accepted        |
| **Active**     | Current reference, policy, plan, or research finding  | Use it, while respecting its type and scope               |
| **Superseded** | Replaced by a newer decision or document              | Read the linked successor; retain only if history matters |
| **Archived**   | No longer maintained but kept for historical context  | Do not use for current behavior                           |

Use `Active` for research that is still relevant, but state when its facts are time-sensitive. A research doc can be active as historical reasoning while its external facts need re-verification.

---

## 6. Standard structure by document type

### Research document

```markdown
# Descriptive research title

<metadata block>

## Question and decision context

## Scope and non-goals

## Summary of findings

## Method and sources

## Evidence and observations

## Analysis and trade-offs

## Recommendations

## Assumptions, gaps, and confidence

## Implications for Orbit

## Revisit when

## Sources
```

Put the answer and key recommendation near the top. Keep raw research notes only when they help another person verify the conclusion. Distinguish source facts from Orbit-specific inference.

### Implementation plan

```markdown
# Descriptive plan title

<metadata block>

## Goal and non-goals

## Current baseline

## Decisions/dependencies

## Scope and deliverables

## Sequence

## Risks and open questions

## Acceptance evidence

## Rollout/rollback, if relevant

## Related docs
```

Plans describe future work, not shipped behavior. Once complete, link implementation evidence and either mark the plan `Superseded`/`Archived` or maintain it as a living roadmap with dated changes.

### Architecture or operational contract

```markdown
# Descriptive contract title

<metadata block>

## Purpose and scope

## Current rule or model

## Responsibilities and boundaries

## Allowed / prohibited behavior

## Examples or canonical test

## Failure modes and recovery

## Related decisions and code

## Review trigger
```

Contracts should be specific, testable, and written in the present tense. If the contract changes, update the code, tests, and docs together where possible.

### Decision record

Continue the repository’s existing `Context → Decision → Consequences` style. For significant decisions, also record the date, status, alternatives considered, and which prior decision it supersedes. Once locked, do not silently rewrite history; add an amendment or a new superseding ADR. This matches the existing [ADR policy](./adr.md).

### User-facing guide

```markdown
# Task-oriented title

<metadata block>

## What you will do

## Before you start

## Steps

## Verify it worked

## Troubleshooting

## Permissions/security notes

## Compatibility and last-tested version

## Related guides
```

Write for a user who may not know Orbit’s architecture. Put prerequisites before steps and the expected result at the end.

---

## 7. Research quality standard

Research should make it possible for a future maintainer to understand not just the conclusion, but why it was reached and what would change it.

### Research process

1. **Frame the question.** State the decision or uncertainty the research should resolve. Avoid open-ended “research SEO” prompts without a scope.
2. **Set boundaries.** Record the product/version, audience, jurisdiction, date range, and exclusions that matter.
3. **Find primary sources first.** Prefer official technical docs, standards, policies, source code, original papers, datasets, and direct product tests. Use secondary sources to find context or competing interpretations, not as the sole support for important claims.
4. **Record evidence as you go.** Link the exact source and identify the claim it supports. For tested behavior, state environment, steps, and date.
5. **Separate evidence from interpretation.** Use phrases such as “The documentation states…” for source facts and “For Orbit, this suggests…” for inference.
6. **Compare alternatives.** Include meaningful options, trade-offs, costs, and why rejected options were not selected.
7. **State uncertainty.** Record missing data, source disagreement, unverified assumptions, and confidence. Do not hide ambiguity to make the recommendation sound decisive.
8. **End with a usable recommendation.** Say what Orbit should do next, what proof would validate it, and what event should trigger another review.
9. **Review before use.** A maintainer checks links, dates, claims, and whether the recommendation still fits the current product.

### Citation rules

- Cite claims close to where they appear, using a Markdown link with a descriptive label.
- Link to the specific page, standard, paper, or dataset, not a search results page.
- Include publication/update date or access date for fast-changing policies and product behavior.
- Do not cite a source for a claim it does not directly support.
- Prefer a small number of strong sources over a long decorative bibliography.
- Do not use a citation as proof that Orbit itself implements the cited behavior.
- If a page is unavailable or a claim could not be verified, say so in the research doc.
- For internal repository baselines, record branch/ref and the date or commit checked where practical.

### Evidence levels

Use these labels when they improve clarity:

- **Verified in product/code:** directly reproduced or inspected in a named version/ref.
- **Primary-source fact:** stated by an authoritative source.
- **Observed:** seen in a test or user conversation; include context and sample limits.
- **Inference:** conclusion drawn from evidence; explain the reasoning.
- **Hypothesis:** plausible but unvalidated belief to test.
- **Unknown:** information not yet available.

Do not present hypotheses or inferred market behavior as verified product or customer facts.

---

## 8. Ownership, review, and update cadence

Every active doc needs an owner and a review trigger. The cadence below is a starting policy; a change to the system or external rule is more important than waiting for a calendar date.

| Document type                                    | Suggested review                                    | Immediate review trigger                                           |
| ------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------ |
| Architecture, layer contracts, security model    | Every 6 months and with structural changes          | Code, schema, or deployment behavior changes                       |
| ADR                                              | At each proposed change that conflicts with it      | A new decision supersedes or amends it                             |
| Technical research                               | Every 6–12 months if still relevant                 | Dependency, platform, standard, or product behavior changes        |
| SEO, legal, privacy, or platform policy research | At least every 6 months                             | Search, legal, platform, or vendor policy changes                  |
| Implementation plan                              | At each milestone or scope change                   | A dependency, assumption, or acceptance gate changes               |
| User setup guide/runbook                         | Every 3–6 months                                    | Release, UI, API, credential, or incident change                   |
| Brand and editorial guidance                     | Every 6–12 months                                   | Audience, positioning, product promise, or visual identity changes |
| Public article/tutorial                          | At the stated review date or when the topic changes | Broken steps, changed client version, or corrected fact            |

### What counts as an update

When reviewing a doc:

1. check its claims against code, product behavior, and linked sources;
2. update the `Last reviewed` date only after that check;
3. add or revise `Next review`/`Review trigger` if needed;
4. correct stale links and contradictions;
5. update status and link a successor if the doc no longer governs current work.

If no content change is needed, a review-only commit can still record that the document was checked. Keep it small and say what evidence was verified in the commit message.

### Avoid meaningless version counters

Do not manually count every edit. Git history answers “who changed what and when.” Use document versions only when an external audience needs a stable revision number or a versioned published contract. The visible review date answers “when was this checked for current accuracy?”

---

## 9. Keeping docs consistent with the product

Before changing a capability, policy, or system boundary, search for docs that describe it. Update the canonical document and its references in the same pull request where feasible.

Use these ownership rules:

- `docs/architecture.md` owns system-level architecture invariants.
- `docs/layers/` owns layer responsibilities and boundaries.
- `docs/adr.md` owns historical decisions and amendments.
- `docs/research/` owns sourced investigation and recommendations; it is not automatically the current implementation contract.
- `docs/pwa-seo-brand-plan.md` owns the phased implementation contract until completed or superseded.
- `docs/design-system.md` owns implemented visual token values, according to ADR-16.
- Source code and tests remain the final evidence of current runtime behavior; docs explain and constrain them but do not override observed implementation silently.
- Brand and content guides own public wording and editorial rules; app code should source repeated brand facts from the single config proposed in the implementation plan.

If two docs disagree, do not leave the reader to choose. Correct the conflict, add a note to the pull request, and clarify which document is authoritative.

### Research to decision to implementation

Use this chain when research leads to a project change:

```text
Question → Research → Decision (ADR or explicit approval) → Implementation plan → Code/docs/tests → Review evidence
```

Not every research note needs an ADR. Use an ADR when a choice has meaningful long-term consequences, closes off alternatives, changes a contract, or is costly to reverse. An implementation plan can link the research and decision; it should not restate them in full.

---

## 10. Naming, links, and navigation

- Use descriptive, stable filenames in lowercase kebab-case: `mcp-setup.md`, `brand-and-legal.md`.
- Prefer a title that states the subject and document type where useful: “SEO research,” “Offline experience plan.”
- Use relative links for files within the same repository so links survive branch/repository navigation.
- Use absolute canonical URLs for external sources.
- Add a “Related docs” section to substantial documents. Link both upstream context and downstream implementation.
- Avoid orphan docs. Every active doc should be linked from `docs/README.md`, another canonical doc, or both.
- Avoid duplicated summaries that will drift. If a summary is necessary, label it as a summary and link to the source of truth.
- Use tables for compact comparisons, lists for independent items, and diagrams only when relationships are easier to understand visually.

### Recommended documentation index

When adding a `docs/README.md`, group links under a compact map such as:

```markdown
# Orbit documentation

## Start here

- Architecture
- Contributing
- Development setup

## System contracts

- Architecture
- Layer contracts
- Performance rules
- Design system

## Decisions and plans

- ADRs
- Current implementation plans

## Research

- Current research, each with status and review date

## Product and public content

- User guides
- Brand and editorial standards

## Operations

- Deploy, release, support, and recovery runbooks
```

The index should help a new contributor choose a reading path and should not reproduce document content.

---

## 11. Pull request and maintenance checklist

For a documentation change, the author or AI agent should report:

- which canonical docs were added or changed;
- the document type and intended reader;
- whether the content describes current behavior, a proposal, or future work;
- sources or implementation evidence checked;
- owner and review trigger;
- any unresolved questions or claims needing a human decision.

Before merging:

- [ ] The document has the required metadata block.
- [ ] Its status matches its level of approval and completeness.
- [ ] The answer/purpose is clear near the beginning.
- [ ] Facts, decisions, hypotheses, and planned work are distinguishable.
- [ ] Claims have nearby evidence or links where needed.
- [ ] Relative links resolve and external links point to the exact source.
- [ ] It links to the canonical source instead of duplicating it.
- [ ] A current owner and review trigger are named.
- [ ] Any code or behavior change and its contract docs agree.
- [ ] The docs index or parent doc links to new active material.

Do not run a full code test suite for a prose-only documentation change unless the PR’s tooling or repository policy requires it. For documents containing commands or code, verify those examples where feasible and say which ones were not run.

---

## 12. Instructions for AI documentation agents

When drafting or updating Orbit documentation:

1. Read the relevant canonical docs before proposing a change, especially architecture, ADRs, relevant layer contracts, and current plans.
2. Search for existing docs on the same subject and avoid making a competing source of truth.
3. Inspect the current code or product behavior when the document makes implementation claims. State the branch/ref and date checked when useful.
4. Do not treat research recommendations as approved decisions unless the status or maintainer instruction says they are accepted.
5. Never invent dates, owners, sources, citations, product capabilities, metrics, or review results. Use an explicit unresolved marker if information is missing.
6. Apply the metadata block and the structure for the document’s type.
7. Preserve locked ADR history; propose an amendment or superseding decision instead of rewriting a prior decision.
8. Update backlinks from the docs index or parent doc.
9. In your handoff, summarize what changed, what evidence was checked, any links not verified, and what requires maintainer judgment.
10. Do not mark the document `Active` if it is only a proposal awaiting approval.

---

## 13. Adoption plan

Adopt this standard incrementally:

1. Add a docs index and link the most important contributor reading path.
2. Apply the metadata block to new docs first.
3. Add metadata to active, high-impact docs as they are next reviewed—start with architecture, SEO/brand plans, research summaries, and runbooks.
4. Mark stale or replaced docs `Superseded` or `Archived` and link the current source.
5. Create new folders only when the number of documents makes navigation materially better.

Do not launch a large metadata-only rewrite of every file. The goal is better ownership and findability, not a cosmetic migration that creates churn.

---

## 14. Related external guidance

- [Google: Helpful, reliable, people-first content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content) — useful for public content quality; it is not an internal documentation format standard.
- [Google: Guidance on generative AI content](https://developers.google.com/search/docs/fundamentals/using-gen-ai-content) — review and accuracy expectations when AI assists with public content.
- [GitHub: About wikis and documentation](https://docs.github.com/en/communities/documenting-your-project-with-wikis/about-wikis) — project documentation context.

Orbit’s own architecture and contribution rules remain authoritative for the repository’s technical contracts and workflow.
