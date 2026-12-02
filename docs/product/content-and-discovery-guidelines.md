# Orbit Content and Discovery Guidelines

**Type:** Guide  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejugupta.dev>  
**Created:** 2026-11-29  
**Last reviewed:** 2026-11-29  
**Last verified:** unverified  
**Describes:** current  
**Review trigger:** audience, product capabilities, claims, or distribution channels change  
**Purpose:** The editorial operating guide for public pages, docs, and blog.

> Editorial operating guide for Orbit’s public website, docs, blog, technical guides, experiments, and case studies. Follow this before drafting or publishing. It is designed for human writers and AI writing agents.

**Brand source:** [Orbit Brand Guidelines](./brand-guidelines.md)  
**Repository SEO implementation plan:** [PWA, SEO & Brand plan](./plans/pwa-seo-brand-plan.md)  
**Repository SEO research:** [SEO research](../research/seo.md)

---

## 1. Editorial mission

Help teams and builders understand how to coordinate shared work with AI agents, connect tools through MCP, and evaluate Orbit honestly. Every page should solve a real reader problem or share first-hand evidence another builder can use.

Orbit is starting with zero customers. The editorial program should earn trust and learn which problems matter; it must not simulate scale or social proof.

### Editorial north star

Before publishing, answer this question:

> If this page brought no search traffic for six months, would it still be useful to a person trying to do this task?

If the answer is no, the page probably needs a better reader purpose, more original insight, or should not be published.

---

## 2. Audience and topic focus

### Initial audience hypotheses

Write primarily for:

1. developers and technical founders connecting AI agents to shared work;
2. small teams experimenting with human-agent collaboration;
3. MCP implementers evaluating task/workspace integrations and their permission boundaries.

These are hypotheses, not proven segments. Learn from interviews, product usage, support requests, and Search Console queries. Avoid broad content for “everyone who wants to be productive.”

### Content pillars

Keep most publishing inside these related pillars:

1. **MCP implementation and setup** — connecting supported clients, authentication, permissions, troubleshooting, and working examples.
2. **Human-agent workflows** — how people and agents can share task context, plan work, update cards, and review actions.
3. **Trust and control** — permission scope, human oversight, activity history, safe rollout, and known limits.
4. **Practical product building** — first-hand engineering notes on realtime collaboration, offline-friendly work, sync, and architecture, with enough context to be useful beyond Orbit.
5. **Orbit product information** — clear feature docs, changelog, roadmap status, and release notes that distinguish shipped from planned.

Do not branch into unrelated trending topics just because they appear to have search volume. Reassess the pillars if user evidence points to a different real problem.

---

## 3. What Orbit can publish before it has customers

The absence of customer case studies is not a content problem. Do not manufacture one. Publish from product knowledge and builder experience instead:

- client-specific MCP connection guides that are tested against the current client version;
- a clear guide to what the Orbit MCP server can and cannot do;
- permission and security explainers grounded in the actual implementation;
- practical workflow walkthroughs using clearly labeled demo data;
- integration recipes with copyable configuration and a verified result;
- engineering deep dives that show a real design choice, trade-off, test, or lesson;
- founder notes about a real experiment, including what failed;
- comparison or alternatives pages only when they contain fair, substantive, current analysis and are not thin keyword doorway pages;
- product updates and changelog entries that help existing and prospective users understand changes;
- small tools, examples, or templates that solve a real problem without requiring a sign-up.

### Formats that may be called “case studies”

Use labels that tell readers exactly what evidence they are reading:

| Format                                                | Honest label                              | Required evidence                                                                                   |
| ----------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| A real customer or design partner used Orbit          | Customer story / case study               | Participant permission, context, workflow, approved quotes and data, timeframe, and limitations     |
| Orbit’s own team solved a product/engineering problem | Build case study / engineering case study | Real problem, constraints, alternatives, decision, implementation, evidence, trade-offs, and status |
| A proposed workflow using sample data                 | Workflow walkthrough / demo               | Clearly marked hypothetical or demo data; reproducible steps; no implied customer outcome           |
| A small test by the founder                           | Experiment report                         | Method, dates, sample size, result, limitations, and what changed                                   |

Until a real external team has used Orbit, prioritize setup guides, workflow walkthroughs, technical explainers, build case studies, and experiment reports. “Case study” should not be used without a clarifier when it could be mistaken for customer proof.

### Customer story consent

Before drafting a customer story, get written approval for the participant’s name or anonymity preference, company details, quotes, screenshots, metrics, and publication channels. Let them review factual details and quotations. Never pressure a participant to make a positive claim. Disclose incentives or other material relationships.

---

## 4. SEO and agent discovery principles

### People-first content wins the editorial decision

SEO helps people discover a useful page; it is not a reason to create a page without a reader need. Google’s current guidance emphasizes original, accurate, useful content and warns against publishing many lightly edited or AI-generated pages that add little value. There is no required article length or guaranteed ranking recipe.

### Search basics for every public page

- Give the page one clear purpose and a descriptive title and main heading.
- Answer the main question early, then add explanation, steps, examples, evidence, and caveats.
- Use headings that accurately describe the section that follows.
- Use a stable, readable URL and a unique description suitable for the page.
- Link to related public Orbit docs and relevant primary sources using descriptive link text.
- Keep links as normal crawlable links; do not hide essential navigation behind click handlers.
- Use screenshots, diagrams, code, and tables when they clarify the task. Add useful alt text and provide enough surrounding text to explain them.
- Mark a page as updated only when you meaningfully reviewed and changed it; preserve the original publication date where appropriate.
- Merge, redirect, or remove pages that are obsolete, duplicative, or no longer useful. Do not keep stale setup instructions live without a warning.
- Ensure public pages work without an account. Keep private app pages noindexed as described in the repository’s technical SEO plan.

### AI search and answer engines

Do not promise to “rank in AI,” target invisible prompt phrases, or add special markup that claims to guarantee citations. Google says its AI features rely on established search systems and have no special eligibility requirements beyond standard SEO and content practices. Make the page crawlable, clear, original, accurate, and worth citing. Structure answers so a reader or agent can identify the conclusion and its supporting detail without stripping away the context or caveats.

### Agent and integration discovery

For a person or coding agent evaluating Orbit, public pages should make these facts easy to retrieve:

- what Orbit is and who it is for;
- whether the MCP server is remote or local and which transports it supports;
- how authentication and permissions work;
- what tools/actions are available;
- setup instructions for supported clients;
- current limitations, availability, and compatibility;
- where to report issues and find versioned documentation.

Keep this information consistent between the website, README, package metadata, server metadata, and eligible MCP directories/registries. Review [official MCP Registry publishing requirements](https://github.com/modelcontextprotocol/registry/blob/main/docs/guides/publishing/publish-server.md) before listing. Do not assume every MCP client automatically searches a central registry, and do not imply a registry listing guarantees usage.

### Backlinks and citations

The goal is to create material worth referencing, not to manufacture link counts.

Good ways to earn relevant links:

- publish a genuinely useful integration guide or maintained code example;
- contribute a clear explanation, benchmark, or implementation lesson with original evidence;
- participate in the MCP and developer communities with substantive answers, linking only when the page directly helps;
- offer a relevant talk, interview, guest tutorial, or podcast contribution with original expertise;
- share a free tool or template that is useful even without an Orbit account;
- ask collaborators to review or reference a resource when it is genuinely relevant, without requiring reciprocal links.

Do not buy ranking links, automate comment/forum links, trade links at scale, create irrelevant directory submissions, or pay for articles whose links pass ranking credit. Disclose sponsorships and qualify paid links appropriately. Never require a customer to link to Orbit as a condition of using the product. See [Google’s link spam policy](https://developers.google.com/search/docs/essentials/spam-policies).

---

## 5. Article types and required structure

### A. How-to or integration guide

Include:

1. **Outcome:** what the reader will accomplish and who the steps are for.
2. **Prerequisites:** account, client/version, permissions, keys, and environment.
3. **Tested configuration:** copyable steps/code, with placeholders explained and secrets kept out of examples.
4. **Verification:** how to know the setup worked, ideally with a safe, reversible first action.
5. **Troubleshooting:** likely failure modes, exact error text if helpful, and fixes.
6. **Security and scope:** what access is granted and how to revoke or rotate it, when relevant.
7. **Compatibility and maintenance:** tested date/client version, product version where known, and where to check updates.
8. **Next step:** a relevant doc or product action, clearly labeled and not disruptive.

Test every command and configuration against the current product. If a client changes, update the guide or clearly mark it as outdated.

### B. Technical explainer or engineering deep dive

Include:

- the practical problem and why it matters;
- the system constraints and relevant terminology;
- the chosen approach and alternatives considered;
- a diagram, code excerpt, or example where it improves comprehension;
- evidence such as a test, trace, measured result, or reproducible observation;
- limitations, costs, failure modes, and what remains unsolved;
- clear separation between Orbit’s implementation and general industry guidance;
- links to primary references and deeper public docs.

Do not turn an internal architecture document into marketing by removing trade-offs. Explain why the lesson may matter to the reader outside Orbit.

### C. Workflow walkthrough

Include:

- the starting situation and desired result;
- the human’s role and the agent’s role;
- the exact setup and task steps;
- permissions and confirmation points;
- what the agent can observe or change;
- the result using demo/sample data, labeled as such;
- failure paths and human review;
- a note that the example demonstrates a workflow, not a measured customer outcome.

### D. Experiment report

Include:

- question or hypothesis;
- dates, participants/sample size, setup, and method;
- what was measured and how;
- results, including null or negative results;
- limitations and confounders;
- what Orbit changed because of the result;
- participant consent and anonymization details where applicable.

Do not generalize a tiny internal sample into a universal productivity claim.

### E. Customer case study (only when evidence exists)

Include:

1. customer/team context and permission-approved description;
2. the problem before Orbit, in the customer’s words where approved;
3. prior workflow and constraints;
4. why they evaluated or adopted Orbit;
5. how they implemented it, including agent/client setup and scope;
6. timeframe and actual usage context;
7. outcomes with baseline, measurement method, and attribution limits;
8. what did not work or remains difficult;
9. approved quote(s), clearly attributed or explicitly anonymous;
10. date, product state/version, disclosure of incentives, and customer approval.

If there is no defensible metric, tell the qualitative story without adding a number. Distinguish correlation from causation. Do not imply the result is typical.

---

## 6. Editorial workflow for human and AI writers

### Before drafting

1. State the intended reader and their concrete question or task.
2. Search existing Orbit docs and published pages. Update a useful existing page instead of creating a near duplicate.
3. Confirm the relevant product behavior in the current public release or code/docs. Record uncertainty.
4. Review the search results and primary sources to understand what is already available. Identify what original value Orbit can add.
5. Write a one-sentence thesis and list the evidence/examples needed to support it.
6. Choose the format: guide, explainer, workflow, experiment, build case study, or customer case study.

### During drafting

- Follow [Orbit Brand Guidelines](./brand-guidelines.md).
- Use the reader’s words where known; do not invent search demand or customer language.
- Put the useful answer near the beginning, then provide enough context to use it safely.
- Link to primary sources for technical, security, protocol, and policy claims.
- Keep facts, recommendations, opinions, and hypotheses distinct.
- Mark planned features and demo data plainly.
- Use AI for outlining, editing, and research support if useful, but a responsible human must validate the product facts, citations, examples, commands, and final page. AI assistance is not a substitute for first-hand evidence or editorial responsibility.
- Disclose AI assistance when a reader would reasonably care how substantial content was produced; do not use AI to mass-produce pages.

### Before publishing

An editor or maintainer verifies:

- every factual product claim against the current product;
- every code/config example by running it where feasible;
- every link, citation, image right, quote, and consent;
- title, main heading, URL, description, canonical, and internal links;
- accessibility basics, readability, image dimensions, and meaningful alt text;
- no private user data, credentials, or confidential customer details;
- no unsupported metrics, comparative claims, guarantees, or “best/first/only” claims;
- a clear owner and review date for instructions likely to become stale.

AI agents must return a **fact-check note** with drafts: claims that were verified, claims that need human confirmation, sources used, code steps not run, and any product/version uncertainty. Do not silently fill missing facts with plausible-sounding details.

---

## 7. Search intent and topic selection

Choose a topic because a plausible Orbit reader needs it, not because a keyword tool reports a large number.

For each proposed page, record:

| Field       | Question                                                            |
| ----------- | ------------------------------------------------------------------- |
| Reader      | Who is this for?                                                    |
| Need        | What question or task brings them here?                             |
| Intent      | Learn, compare, troubleshoot, implement, or evaluate?               |
| Evidence    | What first-hand knowledge, test, source, or example will Orbit add? |
| Orbit fit   | Why is Orbit a credible publisher for this topic?                   |
| Destination | What relevant next page or product action should the reader take?   |
| Maintenance | What could become stale and who will review it?                     |

Prioritize specific needs near Orbit’s credible experience: MCP setup and troubleshooting, agent permissions, shared task workflows, and practical realtime/offline engineering. Broad terms such as “project management software” are highly competitive and do not by themselves justify a page.

### Avoid

- one page per tiny keyword variation;
- programmatic pages without distinct, useful information;
- generic “top tools” lists with no real testing;
- competitor comparison pages that are mostly copied feature tables;
- claims that Orbit is better without a fair method and evidence;
- summarizing another article or AI answer without adding original insight;
- publishing just to keep a calendar streak.

---

## 8. Cadence and sustainable publishing

There is no search-ranking bonus for posting every day or every week. Google explicitly says there is no preferred word count and warns against publishing just to appear fresh. Set a pace that leaves time for product work, evidence, editing, distribution, and maintenance.

### Recommended starting rhythm

- **One substantial public resource every 2–4 weeks** (roughly 1–2 per month), only when it clears the quality bar.
- **One short product note or changelog entry when there is a real release or meaningful change.** Do not manufacture news.
- **One monthly content review** to fix stale instructions, broken links, and pages already attracting impressions.
- **One quarterly strategy review** of audience, topic performance, sign-up quality, and user feedback.

This is a capacity recommendation for a small early-stage team, not an SEO rule. If only one strong guide can be made in a month, publish one. If there is no useful new material, improve an existing page or conduct user research instead.

### Sustainable operating model

For each page, budget time for research, a real test or example, review, publication, distribution, and later maintenance. Prefer one well-maintained canonical guide over repeated rewrites across the blog, docs, and README. Repurpose an article into a short social post, discussion answer, diagram, or demo only when each adaptation fits that channel and adds value.

---

## 9. Distribution and link earning

Publishing is only one part of discovery. For each useful page:

1. add it to relevant product docs and link to it from the public site;
2. share it where its intended readers already gather, following the community’s rules;
3. answer real questions in developer forums and link only if it directly helps;
4. send it to people who would find it useful, with a short personal note and no demand for a link;
5. offer original examples or expertise to relevant newsletters, podcasts, event organizers, or technical publications;
6. track referral visits, citations, qualified sign-ups, and product activation—not link count alone.

Do not automate outreach spam, buy links, arrange excessive reciprocal links, or require customer links. A relevant editorial mention earned because the page is useful is more sustainable than a pile of low-quality links.

---

## 10. Measuring whether content helps

At low traffic, small sample sizes are noisy. Review direction and qualitative evidence; do not claim success from a handful of visits.

### Discovery metrics

- pages indexed and crawl/indexing issues from Search Console and Bing Webmaster Tools;
- impressions, queries, clicks, and click-through trends by page;
- referrals and citations from relevant communities or publications;
- MCP Registry/client-directory presence where eligible and available.

### Audience and product metrics

- qualified visitors who start sign-up or request access;
- activation (the first meaningful board/task action) and completion of MCP setup, if instrumented;
- returning visitors and direct referrals;
- interview feedback on whether a page answered the question and influenced evaluation.

Use privacy-respecting measurement consistent with Orbit’s analytics and legal decisions. Do not optimize for raw impressions while sign-ups, activation, and useful feedback stay flat. Keep Search Console baselines before large site/domain changes, as the repository plan recommends.

### Review decisions

- **Improve:** impressions but weak clicks may mean the title/snippet does not match intent; visits without useful engagement may mean the page or landing path misses the reader’s need.
- **Expand:** a page attracts relevant queries or repeated support questions and has more genuinely useful material to add.
- **Consolidate:** multiple pages compete to answer the same question.
- **Retire:** the page is inaccurate, unsupported, or no longer useful; redirect only to a close replacement.

These are diagnostic prompts, not guaranteed causal explanations.

---

## 11. Brief template

Copy this into an issue or draft before writing:

```markdown
## Content brief

- Working title:
- Format:
- Intended reader:
- Reader question/task:
- Search or discovery intent:
- One-sentence answer/thesis:
- Why Orbit is credible on this topic:
- Original evidence/example to include:
- Product/version checked:
- Primary sources to cite:
- Related Orbit pages to link:
- Claims that need verification:
- Limitations or caveats:
- Desired next step for the reader:
- Owner/editor:
- Planned publish date:
- Review date or staleness trigger:
```

---

## 12. Final publishing checklist

### Reader value

- [ ] The page serves a defined reader and a real question or task.
- [ ] The answer is useful even if the reader never signs up.
- [ ] Orbit adds original evidence, experience, testing, or analysis.
- [ ] It is more helpful than simply rewriting the existing top results.

### Accuracy and trust

- [ ] Product behavior, setup, versions, and limitations are verified.
- [ ] Demo, hypothetical, internal, and customer evidence are labeled correctly.
- [ ] Quotes, screenshots, names, and metrics have permission.
- [ ] Metrics include method, timeframe, baseline, and caveats.
- [ ] Sources are linked and accurately represented.
- [ ] AI-assisted material received human fact-checking and editing.

### Discovery and experience

- [ ] Descriptive title, one clear H1, useful headings, readable URL.
- [ ] Unique page description and canonical handled per the implementation plan.
- [ ] Normal internal links connect this page to relevant public pages.
- [ ] Core content is accessible without login and readable without script interaction.
- [ ] Images have useful alt text, dimensions, and usage rights.
- [ ] No doorway variants, hidden text, keyword stuffing, or link schemes.

### Operations

- [ ] Page owner and review date/staleness trigger are recorded.
- [ ] Related docs, README, product metadata, and MCP descriptions do not contradict it.
- [ ] Distribution plan fits the audience and community rules.
- [ ] Analytics and calls to action are consistent with privacy/legal decisions.

---

## 13. Sources and change policy

This guide was researched on 2026-11-29. Recheck live search, platform, and MCP registry policies before major publishing changes. This document is editorial guidance; technical implementation details remain in the repository’s SEO plan and research.

- Google Search Central: [Helpful, reliable, people-first content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content)
- Google Search Central: [AI features and your website](https://developers.google.com/search/docs/appearance/ai-features)
- Google Search Central: [SEO starter guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide)
- Google Search Central: [Link best practices](https://developers.google.com/search/docs/crawling-indexing/links-crawlable)
- Google Search Central: [Spam policies](https://developers.google.com/search/docs/essentials/spam-policies)
- Google Search Central: [Guidance on generative AI content](https://developers.google.com/search/docs/fundamentals/using-gen-ai-content)
- Google Search Central: [Sitemaps overview](https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview)
- Bing Webmaster Tools: [Webmaster Guidelines](https://www.bing.com/webmasters/help/webmaster-guidelines-30fba23a)
- Bing Webmaster Tools: [IndexNow](https://www.bing.com/webmasters/help/indexnow-0z209wby)
- Model Context Protocol: [Official Registry](https://registry.modelcontextprotocol.io/) and [publishing guide](https://github.com/modelcontextprotocol/registry/blob/main/docs/guides/publishing/publish-server.md)

Update this guide when Orbit changes audience, product capabilities, claims, or distribution channels. Put dated changes in the repository’s decision record when a change affects the positioning or public product promise.
