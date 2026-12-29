# The blog: what a post needs, and the next ones

**Type:** Reference  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-28  
**Last reviewed:** 2026-12-29  
**Last verified:** 2026-12-29  
**Describes:** current (the schedule is a plan)  
**Review trigger:** the way a post is published changes, or the list below runs out  
**Purpose:** Publish a post without forgetting a part, and always know the next one.

## What a post needs

1. The text: `content/blog/<address>.md`, with `title`, `description`, `date`,
   `author`, `topic` and `cover` (the cover in words) at the top.
2. The cover: a drawing in `scripts/generate-blog-art.mjs`, then
   `node scripts/generate-blog-art.mjs`.
3. The card for shared links: `node scripts/generate-assets.mjs`. Commit only
   the new file in `public/og/blog/`.
4. A line in `public/sitemap.xml`.

`src/lib/blog.test.tsx` fails when one is missing. Follow the voice and the claim
rules in the [brand guidelines](../product/brand-guidelines.md): write only about
what people can use today, and try every step before it goes out. The author reads
each post before it carries their name.

## One post a day

A post is part of the app, so it goes live with a production release. A daily
release only for a post is too much, so the plan is:

1. Write a week of posts at once, each with its own date.
2. Release them together.
3. Orbit shows a post from its date on, in the blog, the feed and its own page.

**Step 3 is not built yet.** Today a post shows as soon as it is released, whatever
its date.

If a week has fewer good ideas than days, post less. A useful post stays useful; a
filler makes people stop reading.

## Tell people about new posts

Weekly, or every two weeks when there is less to tell:

1. `node scripts/release.mjs blog-email` writes `content/emails/blog-<today>.md`
   with the posts no email has named yet. The first one becomes the subject. Move
   the best one up, and delete a line to leave a post out.
2. Merge it with the posts. The email goes the
   [same way as every other](./ci-cd.md#w12--send-emails-workflow_dispatch-started-by-deploy-prod):
   a test copy first, then a `production` approval of its own.

Whoever turned news off does not get it.

## The next ones

| #   | Post                                              | Kind    |
| --- | ------------------------------------------------- | ------- |
| 1   | Write a card an agent can finish                  | Guide   |
| 2   | Ten rules to give an agent before you leave it be | Guide   |
| 3   | A morning with three agents: what to check first  | Guide   |
| 4   | Notes for agents, comments for people             | Feature |
| 5   | Put the pull request on its card                  | Feature |
| 6   | Lists that finish cards for you                   | Feature |
| 7   | Why text on a card is never an order              | Notes   |
| 8   | One board for a small team and its agents         | Guide   |
| 9   | Catch up after a day off                          | Guide   |
| 10  | Find anything: search, card numbers and links     | Feature |
| 11  | Read your boards without a connection             | Feature |
| 12  | Sign in with a passkey                            | Feature |
| 13  | Who can see what: teams and board access          | Guide   |
| 14  | How we draw our own blog pictures                 | Notes   |
