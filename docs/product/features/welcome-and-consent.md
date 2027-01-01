# Feature: Welcome page, consent and countries

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-31 · **Last verified:** 2027-01-01 · **Describes:** current · **Cards:** none
**Purpose:** What happens between the first sign-in and the app, where the answer about being recorded lives and what it changes, and where Orbit is open. Why: [ADR-0044](../../decisions/0044-one-question-on-the-account.md).

## What it does (user's words)

"I make an account with Google, GitHub or my email. Orbit asks my name and
picture, I tick that I agree to the terms, and I can tick that they may record how
I use it. Then I land where I was going, also when I came from an invitation."

## The way in

```mermaid
flowchart TD
  A["/auth: sign in, or create account"] --> B["Google, GitHub, email link"]
  A --> P["Passkey (sign in only)"]
  B --> C["/auth/confirm"]
  C -->|agreed before| N["where they were going"]
  C -->|never agreed| W["/welcome?next=…"]
  P --> N
  N -->|never agreed, App.tsx| W
  W -->|Continue| N
  N -->|terms changed since| T["a popup over that page"]
  T -->|Agree and continue| N
```

| Piece                                         | Where                                                              |
| --------------------------------------------- | ------------------------------------------------------------------ |
| Two forms on one page, `?form=create`         | `src/routes/auth/index.tsx`, `components/auth/AuthForms`           |
| First stop after a link or a provider         | `src/routes/auth/confirm.ts`                                       |
| The page                                      | `src/routes/welcome.tsx`                                           |
| The popup when the terms changed              | `src/components/TermsPopup.tsx`                                    |
| Which pages need the terms                    | `needsTerms` in `src/lib/nav/addresses.ts`                         |
| The terms in force, and when we may ask again | `src/lib/consent-rules.ts`                                         |
| Saving an answer                              | `src/lib/consent-answer.ts` → `consent.ts` → `save_consent` (0175) |

- **Any method can make an account**, from either form. Signing in with an address
  Orbit does not know creates one, and the page never says so: that would tell who
  has an account (#223). The welcome page is what makes it an account that can be
  used.
- **Accounts from before there were terms** see the page once, with "Before you go on".
- **When the terms change** (`TERMS_VERSION`), people who agreed before get a small popup
  over the page they opened, never the welcome page
  ([ADR-0064](../../decisions/0064-changed-terms-ask-in-a-popup.md)). It has to be answered;
  signing out and your data are in it. Without a connection it waits.
- **The popup asks about being recorded only after an older yes**, when what we record changed
  since (`RECORDING_VERSION`). The box is not ticked. Every other answer stays as it is.
- **Getting there is a page load**, never a move inside the app: the answer often comes
  while the first page is still hydrating, and its frame would stay above the form.
- **Exempt:** the public pages, `/home/data` (export and delete), sign-out, and agents
  that are already connected. Connecting a new agent needs the terms.
- **A profile saved on the device by an older version** knows nothing about consent
  and is let through; the next answer from the server decides.

## Being recorded

| Who                      | Where the answer is      | What is sent                                                     |
| ------------------------ | ------------------------ | ---------------------------------------------------------------- |
| Visitor                  | nowhere, or this browser | counts: no cookie, no id, no recording                           |
| Visitor who turned it on | this browser             | visits and recordings under a random id                          |
| Account, not asked or no | `account_consents`       | counts; server and agent calls without a person                  |
| Account that said yes    | `account_consents`       | everything about use, linked to the account and its display name |

- **A visitor is never asked** ([ADR-0064](../../decisions/0064-changed-terms-ask-in-a-popup.md)).
  Only the switch on `/usage-data` changes it for that browser.
- The browser follows the account's answer (`TrackingNotice`), so a second device
  never asks again. `FlagSync` names the account to PostHog only after a yes,
  with its display name when the yes was to the terms in force, and never an email
  address ([ADR-0063](../../decisions/0063-a-display-name-in-analytics.md)).
- The web server knows it from the cookie `ob_rec`, which holds the account's id, so
  one person's yes never counts for the next on a shared browser
  (`src/server/recorded.ts`). The agent server reads it with the token.
- **Asked again** after a no: 1, 3 and 7 days, then every 14 days, in India and the
  United States; after 183 days elsewhere. Turning it off after a yes starts at the
  longest wait. The card sits in a corner and blocks nothing.
- `consent_log` keeps every answer with its version, page, country and time. It goes
  when the account goes.
- **Deleting the account** puts its id into `analytics_erasures`. The web server looks
  twice an hour and asks PostHog to delete the person, the events and the recordings
  (`src/server/analytics-erasure.ts`). It needs `POSTHOG_ERASE_KEY`
  ([posthog.md](../../runbooks/posthog.md)).

## Countries

`src/server/countries.ts`, on every request, from Cloudflare's `cf-ipcountry`.

- **Always open:** India, the United States, the United Kingdom. In the code.
- **More, without a release:** the PostHog flag `open-in-country`, with a release
  condition on the person property `country` (two letters, such as `CA`). An answer is
  kept for five minutes.
- **Everywhere else** every address stays what it is, answers 403 and shows the closed
  screen (`components/closed`). A visitor sees a front page: what Orbit is, a button that
  counts one more wish for their country, GitHub and our email address
  ([ADR-0049](../../decisions/0049-a-front-page-where-orbit-is-closed.md)). Somebody signed in
  sees why, and sign out, export and delete. Neither links to anything that would not open
  ([ADR-0046](../../decisions/0046-a-closed-country-replaces-the-app.md)).
- **Two parts do it.** `App.tsx`, the router's root, draws the closed screen in place of
  the app, so the page is never made and reads nothing. `countryGate` refuses every
  server function that is not in its short list, a new one too. An app that was open
  before the trip reloads at the first refusal.
- **Nobody signs in there**, also not with a link from an email. Somebody signed out
  writes to us, from the address of the account, and we export or delete by hand.
- **Works from everywhere:** unsubscribe, the export and the deletion for somebody
  signed in, and agents that are already connected.
- **Trying it on preview:** add `?country=DE` to any address. It lasts an hour, or until
  `?country=IN`. It can only close, never open.
- **No country** (local, CI) is open. Unknown and Tor are closed.

## Events

`sign_in_requested` and `signed_in` (method, form), `signed_in_with_passkey`,
`welcome_done`, `tracking_answered` (answer, place), `country_blocked` (country, route),
`country_wanted` (country).
See [observability.md](../../runbooks/observability.md).

## Tests

`e2e/j17-welcome.spec.ts`, `src/lib/consent-rules.test.ts`,
`src/components/TermsPopup.test.tsx`,
`src/components/TrackingNotice.test.tsx`, `src/server/countries.test.ts`,
`src/server/analytics-erasure.test.ts`, `src/routes/auth/confirm.test.ts` and
`supabase/tests/75_consent.test.sql`.
