# Orbit Brand Guidelines

**Type:** Guide  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-29  
**Last verified:** 2026-12-28  
**Describes:** current  
**Review trigger:** audience, positioning, product promise, or visual identity change; every 6-12 months  
**Purpose:** The brand source of truth: name, tagline, voice, visual identity, claims.

> Working brand and growth guide for Orbit. This document is for the product team and any human or AI agent writing, designing, or describing Orbit. It is a strategic guide, not a claim that every planned feature has shipped.

**Related repository docs:** [PWA, SEO & Brand plan](./plans/pwa-seo-brand-plan.md), [SEO research](../research/seo.md), [Brand and legal research](../research/brand-and-legal.md), [Design system](../standards/design-system.md), [Architecture](../architecture/overview.md).

---

## 1. Brand in one minute

**Name:** Orbit  
**Category:** A shared work workspace for teams and AI agents  
**Positioning:** Orbit gives people and AI agents one shared place to organize work, discuss it, and act on it—with permissions and activity visible in the same workspace.  
**Primary tagline:** **A shared workspace for people and AI agents.**  
**Short description:** Boards, chat, and AI agents in one shared team workspace.  
**Long description:** Orbit is a collaborative workspace for teams and AI agents. Organize work on boards, discuss it in chat, and connect agents through MCP. People and agents work with shared context, while permissions and activity stay consistent across the workspace.

### Copy to reuse

**Homepage headline**  
Work moves better when everyone shares the same context.

**Homepage supporting copy**  
Orbit brings your team’s boards, conversations, and AI agents together in one workspace. People and agents can work on the same tasks, with permissions and activity built in.

**GitHub repository description**  
`A shared workspace for people and AI agents, with Kanban boards, realtime chat, and an MCP server.`

**One-sentence explanation**  
Orbit is a team workspace where people and AI agents can coordinate work on shared boards and in chat.

Treat these as approved starting points. Update them when the product or positioning changes, and keep the website, README, package metadata, MCP server metadata, social profiles, and public docs aligned.

---

## 2. Who Orbit is for

### Primary audience to learn from

Start with technically fluent small teams and individual builders who already use AI coding or work agents and need a practical way to coordinate the work those agents touch. Likely early readers include:

- developers and technical founders experimenting with agent-assisted work;
- small product and engineering teams coordinating tasks across people and agents;
- builders who want their agent to work with shared, structured task context rather than isolated prompts.

These are **initial audience hypotheses**, not validated customer segments. Use conversations, sign-ups, usage, and support questions to refine them. Do not write as if Orbit has product-market fit, a proven enterprise buyer, or a known ideal customer profile until there is evidence.

### The need Orbit addresses

Work is split between task boards, conversations, and AI tools. When the context lives in separate places, people repeat instructions, lose track of changes, and struggle to see what an agent did. Orbit’s product direction is to bring shared work and agent actions into a common workspace with consistent permissions and visible activity.

### The distinction to make clear

Orbit is not best described as “another Kanban board” or “an AI that manages your team.” Explain the useful intersection:

1. teams organize work using boards and cards;
2. people discuss work in the workspace;
3. AI agents can interact through MCP using permission-scoped operations;
4. people and agents share the same underlying work context and activity history.

The first three points describe capabilities documented in the repository. The fourth is the product promise; phrase the details carefully and verify the current implementation before making a specific claim.

---

## 3. Brand promise and proof

### Promise

**One shared place for the work, the conversation, and the agents helping with it.**

### Proof points available in the repository

The README and architecture describe boards, lists, cards, realtime chat and comments, an MCP server, permission-scoped agent operations, shared timelines/notifications, and cached reads for boards and workspace pages. Use these as product proof only after confirming each is available in the public release being described.

### Trust is part of the product story

AI-agent access should be described alongside its boundaries. Explain what an agent can do, whose permissions it uses, what a user must configure, and where actions appear. Avoid suggesting that agents have unrestricted access or act independently of a user’s authorization.

### Claim discipline

Use a claim only when it is:

- true for the current public product or explicitly labeled as planned;
- specific enough to explain what a person can do;
- supported by a working product flow, public documentation, or reproducible measurement;
- clear about important limits, availability, or setup requirements.

Do not invent customer counts, adoption, speed improvements, productivity gains, reliability guarantees, security certifications, integrations, or testimonials. Do not describe an unreleased roadmap item in present tense.

**Licence: say "source-available", never "open source"** ([ADR-0020](../decisions/0020-source-available-issues-only.md)). Orbit is licensed under PolyForm Noncommercial 1.0.0, which forbids commercial use and so is not an open-source licence. Do not write "open source", "OSS" or "free software" about Orbit anywhere: pages, docs, the repository description, listings, or posts. When the licence needs summarising, use the standard one-liner:

> Orbit is source-available under the PolyForm Noncommercial License 1.0.0: free for personal, research and noncommercial use; commercial use needs a separate licence.

---

## 4. Naming and terminology

- Use **Orbit** as the product name; capitalize it exactly this way.
- Use **Orbit workspace** when readers need a category clue.
- Use **AI agent** for a software agent acting through a supported integration. Say “MCP server” when discussing the protocol or setup.
- On first mention, expand **Model Context Protocol (MCP)** in broad-audience writing. In developer documentation, “MCP” is fine after the page title or opening sentence makes the subject clear.
- Prefer **people and agents**, **shared work**, **board**, **card**, **workspace**, and **activity** where accurate.
- Use **realtime** consistently if that is the established product spelling. Avoid changing between “real-time” and “realtime” within one property.
- Treat Flowdeck as the former name only when explaining the rebrand or preserving historical context. Do not use it as a current product label, SEO keyword target, or confusing transitional logo.
- Avoid “autonomous teammate,” “AI employee,” “works by itself,” and similar language unless the product genuinely supports those capabilities and the scope is clearly stated.

### Preferred versus weak descriptions

| Prefer                                                           | Avoid                                                                |
| ---------------------------------------------------------------- | -------------------------------------------------------------------- |
| “Connect an MCP-compatible agent to a board with scoped access.” | “Give AI access to everything.”                                      |
| “People and agents can update shared work.”                      | “Your AI team runs itself.”                                          |
| “Changes appear in the shared activity timeline.”                | “Never lose track of anything again.”                                |
| “Designed for teams exploring agent-assisted workflows.”         | “The world’s leading agent-native platform.”                         |
| “Free today,” if confirmed and current.                          | “Free forever,” unless that is a deliberate, supportable commitment. |

---

## 5. Voice and writing style

Orbit sounds like a thoughtful builder explaining a useful tool to another builder: clear, curious, specific, and candid.

### Voice rules

1. **Be concrete.** Describe the action, workflow, and outcome before using abstract category language.
2. **Be technically credible.** Define protocols and permissions accurately; link to primary documentation when it helps.
3. **Be optimistic without hype.** Show what becomes possible, then name the current boundaries.
4. **Be human.** Use direct, readable sentences. Explain jargon on first use for a broad audience.
5. **Be transparent about stage.** Orbit is early. A clear “we’re testing this” builds more trust than invented certainty.
6. **Give credit.** Link to original research, projects, and ideas. Separate Orbit’s implementation from industry conventions.

### Style rules

- Use sentence case for headings.
- Use active voice and short paragraphs.
- Use examples, screenshots, diagrams, and code when they make an explanation easier to use.
- Use “you” for instructions and “we” only for the Orbit team’s own actions, decisions, or experience.
- Avoid unexplained superlatives, vague AI claims, fear-based copy, keyword lists, and repeated slogans.
- Do not write to a word-count target. Write enough to solve the reader’s problem, then stop.

---

## 6. Visual identity direction

The Orbit emblem is a glossy butter-yellow orbital mark (`brand/orbit-logo.svg`), in the hue of the app's default theme (`#f4d249`). Preview and production use the same mark; preview is told apart by its name, **Orbit Preview**. Use the mark as the recognizable signature, while the surrounding product and editorial design stays legible and calm.

- Use the supplied mark consistently; do not redraw, stretch, rotate, recolor, or add effects to the approved asset without deliberate design review. The one approved exception is the mark inside the app as a page's state (loading, saving, done, broken, offline): its motion and looks are fixed in [`design-system.md`](../standards/design-system.md) and ADR-0045. Beside words it is one flat colour, the text's. Marketing pages, emails and icons keep it still, except the header's logo while the next page is on its way, and the browser tab's icon, which gets a blue dot while something is unread.
- Keep enough clear space around the mark and test it on both light and dark backgrounds.
- Pair the mark with the word **Orbit** in a clean, readable wordmark treatment. Do not rely on the symbol alone where the brand is unfamiliar.
- Use the repository’s design tokens as the product UI source of truth. The docs currently specify Inter and a butter accent; do not assume the glossy logo means every surface should use gradients, glow, or saturated yellow.
- Butter is too light to read as text or a thin line on white. On light surfaces use it as a fill with dark text, and put the mark on the dark surface wherever it needs a background (home-screen icons, link cards).
- After changing the artwork, run `node scripts/generate-assets.mjs` and raise `artVersion` in `src/lib/brand.ts`, so installed apps and link previews fetch the new images.
- Prepare a flat, high-contrast small-size/favicon version if the glossy detail becomes unclear at small sizes. Treat this as an asset adaptation, not an unapproved logo replacement.
- Give content images descriptive alt text. Use the logo as decorative with empty alt text when adjacent text already says Orbit; use “Orbit” when the mark is the only brand identifier.

The product design system and the marketing identity have related but distinct jobs: the design system governs interface tokens; this guide governs brand expression and communication.

---

## 7. Growth strategy: earn attention by being useful

Orbit is starting from zero customers. The growth goal is not to look larger than it is. It is to find a narrow group with a real problem, help them evaluate the product, learn from their use, and publish what is useful to the next person with that problem.

### Recommended sequence

1. **Make the public story understandable.** Explain the product, target workflow, current status, agent permissions, and setup in crawlable public pages.
2. **Talk to potential users before scaling publishing.** Ask people who use agents in real team workflows how they coordinate tasks today, what they trust an agent to do, and what would make a shared workspace useful. Record exact language with permission.
3. **Make onboarding measurable and low-friction.** Give interested people a clear route from a public guide to trying Orbit. Track qualified sign-ups and activation, not raw pageviews alone.
4. **Publish from product evidence.** Turn repeated setup questions, experiments, implementation decisions, and observed workflows into useful pages.
5. **Distribute in places where the audience already works.** Share the finished guide in relevant developer communities, forums, newsletters, and social channels only when it answers the discussion and follows that community’s rules.
6. **Earn references through usefulness.** Create an original tool, guide, benchmark, or technically precise explanation that another writer naturally wants to cite. Ask relevant people for feedback; do not buy links or trade links to manipulate rankings.
7. **Review what attracts qualified interest.** Use Search Console query/page data plus product activation and user interviews to decide what to improve or write next.

### Ways to stand out

- Own the useful intersection of **shared team work + MCP + permission-scoped agent actions**, rather than trying to own the entire project-management category.
- Publish runnable, maintained client setup instructions and honest examples, not just broad “AI is changing work” commentary.
- Show exactly how an agent sees and changes work, including permissions and activity traces.
- Share build notes with trade-offs, failed approaches, and lessons that other builders can apply, even if they never use Orbit.
- Make a small, genuinely useful free resource when it fits the product, such as an MCP connection checker, example task workflow, or permission-scope explainer. Do not build a thin free tool solely to target keywords.
- Use direct conversations to learn what people call the problem. Revisit audience and positioning when evidence contradicts the current hypothesis.

### Sustainable growth

Choose a content pace the maintainer can sustain while shipping the product. Favor fewer durable pages that can be tested, maintained, and improved over a stream of disposable posts. Keep the public product promise in step with release status. Reassess the audience, product, and content plan quarterly; do not treat a posting streak as the growth strategy.

---

## 8. Discovery for people, search engines, and agents

### People and search engines

The existing SEO plan is the implementation authority for titles, descriptions, canonical URLs, public route indexing, sitemap, structured data, and noindex behavior. This guide does not replace it.

At the content level:

- Keep important public content in crawlable HTML with descriptive titles, headings, and normal links.
- Link related guides and product documentation with clear, descriptive anchor text.
- Give each page one primary reader task and a distinct purpose; do not publish near-duplicate pages targeting slight keyword variations.
- Keep login-required boards and private workspace data out of the index. Do not expose a different page to crawlers than to people.
- Use descriptive URLs and stable canonical pages. Redirect retired URLs to the closest useful replacement, not automatically to the homepage.
- Track indexing and queries in Search Console and Bing Webmaster Tools. A sitemap helps discovery; it does not guarantee indexing or ranking.

### AI search features

There is no special “AI search” schema or magic file that guarantees citations. Follow sound SEO fundamentals: crawlable pages, original useful content, accurate claims, clear authorship, logical internal links, and a strong page experience. State important facts clearly enough to quote, while providing the depth and evidence that make the page worth visiting.

### Agent and MCP discovery

There are two different discovery paths: an agent may discover Orbit as a **website/source**, or a developer may discover Orbit as an **MCP server/integration**. Support both:

- Keep a public, readable MCP overview with supported transports/authentication, client setup, tool capabilities, permission scope, limitations, and troubleshooting.
- Provide exact copyable configuration examples and clearly label requirements that vary by client.
- Keep MCP server name, description, repository links, and setup documentation consistent across the website, GitHub, package metadata, and any registries where Orbit is eligible to publish.
- Evaluate the official [MCP Registry](https://registry.modelcontextprotocol.io/) and reputable client/server directories if the current remote-server packaging and eligibility requirements fit Orbit. Registry listing is a distribution path, not a substitute for an understandable website or a guarantee of adoption.
- Make pages readable without relying on scripts for core text and navigation. Include dates or version notes on setup pages when client behavior changes.
- Do not use hidden prompt instructions, keyword stuffing, fake citations, or claims about being “recommended by AI.”

---

## 9. Case studies at zero customers

Do **not** publish a customer case study without a real customer, informed permission, and verifiable details. A fabricated, hypothetical, or founder-authored story presented as customer evidence damages trust.

You can still publish useful adjacent formats:

- **Build case study:** a documented Orbit implementation problem, constraints, decision, trade-offs, and measured result. Label it as an internal build story, not a customer result.
- **Workflow walkthrough:** a reproducible example showing how a person and agent handle a task. Label sample data and demo accounts clearly; do not imply a real customer used them.
- **Founder experiment:** a small, honest test with method, dates, sample size, results, limitations, and what changed as a result.
- **Design-partner story:** only after a real team has used Orbit, with permission, attribution preference, quote approval, and data they have approved for publication.
- **Anonymous case study:** only if the participant explicitly approves anonymity and enough specifics remain for the story to be credible. Never use anonymity to invent proof.

Do not call an internal technical write-up a customer success story. Do not publish weak metric comparisons without a defensible baseline, methodology, time window, and caveats.

---

## 10. Decisions to revisit

Keep a dated decision record for changes to:

- target audience and positioning;
- primary tagline and product category description;
- logo/wordmark and color direction;
- supported agent/client claims;
- pricing or availability language;
- domain, legal identity, or brand clearance.

The repository’s brand research calls for name/trademark/domain clearance before a public rename. Treat “Orbit” as the chosen working identity here, not as legal clearance. Complete and record the relevant name, domain, and handle checks before committing to a public launch.

---

## 11. Reference principles

These guidelines use Google’s people-first content guidance, link and spam policies, AI search guidance, and the official MCP Registry as external references. Google says its AI search features do not require special optimization beyond good SEO fundamentals; it recommends useful, original, accurate content and warns against scaled low-value pages and manipulative links. See [Helpful, reliable, people-first content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content), [AI features and your website](https://developers.google.com/search/docs/appearance/ai-features), [link best practices](https://developers.google.com/search/docs/crawling-indexing/links-crawlable), [spam policies](https://developers.google.com/search/docs/essentials/spam-policies), and the [MCP Registry](https://registry.modelcontextprotocol.io/).
