# Feature: Emails

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2027-01-01 · **Last verified:** 2027-01-01 · **Describes:** current · **Cards:** none
**Purpose:** Which emails Orbit sends, to whom, when, and how to stop them.

## What it does (user's words)

"I get an email when I sign in with a link or somebody invites me. Now and then there is
one about what is new, and I can turn those off. They never come all at once."

## Rules & limits

| Email                         | Who gets it                | Can be turned off |
| ----------------------------- | -------------------------- | ----------------- |
| Sign-in link, change of email | Who asked for it           | No                |
| Invite to a workspace         | The invited address        | No                |
| The terms or policy changed   | Everybody with an account  | No                |
| A new version, new blog posts | Everybody who left news on | Yes               |

- **News is off** with the switch in your account under Notifications, or with the link at
  the end of each such email. That link works without signing in and from every country.
- **The maintainer reads and approves every email to everybody**
  ([ADR-0042](../../decisions/0042-emails-need-an-approval.md)).
- **One at a time, six hours apart,** the policy before a version before the blog. The time
  can be changed and one email can go at once
  ([ADR-0062](../../decisions/0062-approved-emails-wait-in-a-queue.md)).
- **At most 50 a day** of these, so that sign-in links always get through. Once per person.
- Preview sends only test copies, to its own address.

## Data

`news_emails`, its deliveries and `news_email_settings` (`0168`, `0172`, `0187`). The texts
are files in `content/emails/`; the look of all of them is `src/lib/emails.ts`.

## Web surface

`src/components/profile/NewsEmailsSection.tsx`, `/unsubscribe/<id>`. Every email can be seen
in the playground.

## MCP surface

`invite_member` sends an invite, as the app does. No tool sends any other email.

## Network & failure behaviour

An email that fails is tried again by the next run, every half hour. An address that the
provider refuses for good is passed over. Without a mail key an invite shows its link to copy.

## Telemetry

`setting_changed` when somebody turns news on or off. Opens and clicks are not tracked.

## Known gaps

- Taking back an approved email that still waits is done in the database.

## Checks

`supabase/tests/69_news_emails.test.sql`, `supabase/tests/82_email_queue.test.sql`,
`src/server/news-emails.test.ts`, `src/lib/emails.test.tsx`

How to write and send one: [CI/CD, W12](../../runbooks/ci-cd.md#w12--send-emails-workflow_dispatch-started-by-deploy-prod).
