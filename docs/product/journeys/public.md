# Public site and email

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** a public page, email or analytics choice changes  
**Purpose:** Walk everyone who is not inside the app: visitors, readers, crawlers and the email inbox.

Marks: **(new)** needs something Orbit does not have today.
Public pages have no panes, load without signing in, and share one header
(Docs, Sign in) and footer (Privacy, Terms, Contact, Roadmap, Changelog).

## Visitors

### A1 · First visit

**Wants:** to know what this is and whether to try it.
**Today:** the name, a line and a sign-in link.
**Proposed (#186):** one sentence, a live demo board, how people and agents
share it, why to trust it, questions, **Start free**. Signed in, the page is the
same; its nav button reads **Home** instead of **Sign in** (#185).

**Built (#186), the page from the top:** header (logo, **Docs**, **Sign in**
or **Open Orbit**), tagline and headline, **Sign in or create an account** (or
**Open Orbit**) beside **Connect an agent**, an example board drawn with the
app's tokens, what it does, three steps to start, how agent access is limited,
questions, the two buttons again, footer. Each thing it does has a small
picture beside it. The board and the pictures are markup, not
images, so they follow light and dark; on a phone the board shows one list.
Nothing on the page waits for the session: the signed-out buttons are the loading
state. No tracking events and no FAQ structured data yet.

### A2 · Privacy, terms, contact

**Wants:** to check before trusting, or reach a person. Readable pages with
a contents list and "last changed". Contact has three doors (today):
support, privacy, security. When terms change, signed-in people see one
quiet notice with what changed.

**Built (#193):** a reading column with large text, "last changed", a contents
list that stays in view on terms and privacy, and a short summary above the full
text (which is what counts). On contact, one card per door, each opening an
email with its own subject. The "terms changed"
notice is not built.

### A3 · Docs, blog, changelog, roadmap

**Wants:** to learn, or see it is alive (#187, #189, #269). Fast static
pages, search inside docs, copy buttons, back returns to the same place.
The blog link appears only once posts exist.

**Built, docs:** `/docs/mcp` goes from the address, through one tab per app and
the skill, to the rules. The tools are grouped by topic, closed at first, with a
search. Everything to copy has a **Copy** button.

**Built (#187), blog:** `/blog`, `/blog/<slug>` and `/blog/rss.xml`.
A post is one Markdown file in `content/blog` with `title`, `description`,
`date`, `author`, `topic` and `cover` (what its picture shows); it is turned
into HTML at build time. The newest post is large at the top, the others are
cards. Publishing also needs its sitemap line, its social card
(`node scripts/generate-assets.mjs`, commit only the new card) and its cover,
`public/blog/<slug>.webp` with its light twin `<slug>-light.webp` (`node
scripts/generate-blog-art.mjs` draws both); a test fails without them. Every
picture in the blog follows the reader's theme; social cards are always dark,
as other sites show them. Tags, search, a contents
list and related posts wait until there are posts that need them.

### A4 · A broken or private link

| If                  | Then                            |
| ------------------- | ------------------------------- |
| not found           | "Not found", search, a way home |
| private, signed out | sign in, then land on it (B3)   |
| private, no access  | T5                              |

### A5 · Search engines and AI readers

Sitemap, structured data, `llms.txt`, registry listings (#188, #190).
Nothing from a workspace is ever public.

### A6 · "What's new"

After an update, a dot under **You** opens a short list (#161). No pop-up.

### A7 · Analytics choice (#348)

Decided in [ADR-0044](../../decisions/0044-one-question-on-the-account.md): one small
card with **Allow** and **Don't allow**, the same for everyone. Signed in, the account's
answer counts instead and the welcome page asks
([the feature](../features/welcome-and-consent.md)). The switch is in Your data, on
`/usage-data` and in the privacy policy.

## Email (#182)

Every email says who, what and where, has **one** button that lands on the
exact spot, a plain-text version, and a link to settings.

| Email                              | When              | Button     |
| ---------------------------------- | ----------------- | ---------- |
| sign-in link                       | asked             | Sign in    |
| invite                             | invited, resent   | See invite |
| mention or assignment **(new)**    | you were away     | Open       |
| access request **(new)**           | an admin was away | Review     |
| removed from a workspace **(new)** | removed           | none       |
| account deleted **(new)**          | done              | none       |
| weekly summary **(new, off)**      | opted in          | Open Home  |

Not both push and email for the same thing. An opened link that has
expired says so and offers a new one.
