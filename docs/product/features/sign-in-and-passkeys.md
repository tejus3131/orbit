# Feature: Sign-in and passkeys

**Type:** Feature spec · **Status:** Live · **Owner:** Tejus Gupta · **Created:** 2026-12-01 · **Last verified:** 2026-12-13 · **Describes:** current · **Cards:** #104, #105, #110, #114, #223, #234, #238
**Purpose:** How people get in (passwordless: passkeys, one-time email links, Google or GitHub), how they come back to where they were, how they leave (per-device or everywhere), and how an account is deleted or exported.

## What it does (user's words)

"There's no password. I enter my email and Orbit sends me a one-time
link — if I'm new, the link creates my account and Orbit offers to add a
passkey. There's also a button to sign in with a passkey my device
remembers. I can also continue with Google or GitHub. A link I was sent
takes me through sign-in and back to that exact page. Signing out only
ends the session on the device I'm on — there's a separate, clearly
labelled control in settings for signing out everywhere."

## Rules & limits

- **Two forms, one page (ADR-0044):** `/auth` signs in, `/auth?form=create` is for new
  people and leaves out the passkey. Whichever is used, an unknown address gets an account,
  and the [welcome page](./welcome-and-consent.md) follows.
- **Methods** (`src/routes/auth/index.tsx`, `src/lib/auth.ts`):
  - **Passkey:** Supabase Auth WebAuthn (`client.auth.signInWithPasskey`
    / `registerPasskey`, `src/lib/passkey.ts`). The ceremony is
    discoverable, so no email is needed. Raw WebAuthn errors are mapped
    to readable text (`passkeyError`).
  - **Email link:** `signInWithOtp`. The account is created on first
    sign-in.
  - **OAuth:** `google` and `github` only (`PROVIDERS`;
    `src/server/auth-provider.ts` rejects anything else).
- **Managing passkeys (#180):** `/home/security` lists them (added, last
  used), adds one, and removes one after a confirm, all through Supabase
  Auth with the person's own session. The email link still works after
  the last one is removed.
- **Both doors for everyone (#223):** the screen offers the passkey
  ceremony and the email link to every visitor — same buttons, same
  messages, same timing whatever address is typed, known or new. The
  form posts the link request for the typed email; the passkey button
  runs the ceremony with no email at all.
- **Check your inbox (#176):** after a link is requested the screen names
  the address (kept in `sessionStorage`, never in the URL), offers **Send
  again** after 60 seconds, and a way back that keeps the return path. The
  link only works in the browser that asked for it (PKCE).
- **Offline:** the three doors are disabled and the screen says why.
- **Passkey autofill (#110):** browsers with WebAuthn Conditional UI
  offer passkeys through the email field's autofill while the person
  types — `autocomplete="username webauthn"` on the field plus a
  feature-detected `mediation: 'conditional'` request
  (`signInWithPasskeyAutofill`, `src/lib/passkey.ts`). The request is
  aborted the moment an explicit flow takes over (a link or provider
  form submit, the passkey button) — WebAuthn never lets a conditional
  request collide with an explicit ceremony. A resolution only counts
  as a sign-in when the person actually engaged the email field
  (focused or typed into it): conditional UI offers passkeys only on
  that field, so an un-engaged resolution (a success or a failure) was
  never a pick and is ignored, keeping the visitor on the screen with every door intact. A passkey picked from the
  autofill signs in through the same landing as the button; a dismissal
  stays a quiet non-event, and only a failure the person actually caused
  (e.g. an expired challenge after an idle prompt) surfaces inline.
  Browsers without Conditional UI (Firefox, older Safari) never see the
  hint and keep the button as the only passkey door. No `.well-known`
  file or RP ID change is involved — autofill needs neither.
- **Landing:** links and OAuth end at `/auth/confirm`
  (`src/routes/auth/confirm.ts`, PKCE code exchange), which sets the
  session cookies. Every landing path — a full load through
  `/auth/confirm`, the passkey ceremony's client-side navigation, and an
  already-signed-in reload — lists the workspace's boards on the
  dashboard with no manual reload (#234, held by the J0 journeys).
- **Return path:** `?next=` is validated by `safeNext`
  (`src/lib/next-path.ts`): same-origin paths only, ≤ 2,048 characters,
  and ≤ 3,072 once cookie-encoded. It rides the `ob_next` cookie through
  OAuth. Build it with `signInHref` (#111). The MCP consent page returns
  to itself with the OAuth request intact (#104).
- **Signed-out deep links:** app routes (`isAppPath`,
  `src/lib/nav/addresses.ts`) 302 to sign-in and back
  (`src/server/auth-guard.ts`, #105). The guard checks cookie
  **presence**; `/auth` alone verifies the session and sends a signed-in
  visitor on. Expired sessions fail in server fns with
  `AuthRequiredError` (`src/lib/auth-required.ts`).
- **Session verification (#127):** every server-fn session check goes
  through the two gates in `src/lib/require-user.ts`. Everyday actions
  (boards, chat, status, notifications, reads) verify the access token
  **locally** (`requireUser` → `auth.getClaims()`: signature + expiry
  against the project's JWKS, no Auth round trip). Sensitive actions —
  account deletion and export, workspace membership/role/ownership and
  team-membership changes, permanent deletion of a board or workspace,
  invites and join/domain settings, board access grants and requests,
  agent connections, profile security — ask Supabase Auth
  (`requireFreshUser` → `auth.getUser()`). Consequence: a session
  revoked server-side (another device's "sign out of all devices", an
  admin revoke) keeps working for **everyday** actions until its access
  token expires — up to 1 hour — and is refused **at once** by every
  sensitive action. Expired and tampered tokens are always rejected by
  both gates. Local verification needs the project's asymmetric JWT
  signing key (the local dev stack and the hosted projects sign
  asymmetrically — verified); a project reduced to a symmetric key
  falls back to an Auth server call
  (`docs/runbooks/rotate-secrets.md` → JWT Signing Keys).
- **Sign-out scope (#238):** the user menu's Sign out is
  `signOut({ scope: 'local' })` — it ends ONLY the current device's
  session. Supabase's `signOut()` defaults to GLOBAL scope, which used to
  revoke every session for the account from one device; local is now the
  deliberate default everywhere. **Sign out of all devices**
  (`signOutAllDevices`, `scope: 'global'`) is the deliberate extra: it
  lives in `/home/security`. Both ask first, in the one confirmation
  dialog (ADR-0047), and say what they do. Neither action revokes MCP connections — they are
  `api_tokens` rows, not auth sessions, and stay connected until revoked
  from `/home/security` (held by the J1 sign-out journey with a real minted
  connection). Per-user local caches are still cleared on both paths:
  `cacheClear()` after the yes, and the entity store drops with the user-id
  change (`App.tsx`).
- **Session lifecycle (#114):** a session's end is felt everywhere it
  left state, at once.
  - **Sibling tabs:** the signing-out tab arms the broadcast at submit
    and sends it over a BroadcastChannel
    (`src/lib/session-events.ts`) as its own session read confirms the
    end — never before, so a sibling's re-read cannot race the
    still-live cookies. Every sibling still signed in as that user
    drops its in-memory state and re-reads the session (the shared
    cookies are already gone). An EXPLICIT sign-out (both menu paths,
    online and offline) also purges the siblings' local copy of the
    ended session's data and lands them on the signed-out home within
    the same second — no click, no reload (held by the J12
    session-lifecycle journey). A session that ends another way
    (expiry, a revoke noticed on a read) only flips the siblings'
    chrome: local data is kept ([ADR-0022](../../decisions/0022-offline-model.md)
    — offline reloads paint from it), and each page's own stream
    carries it the rest of the way (#251). The broadcast is the answer
    to the parked tab: a quiet board's live stream may not refuse for
    up to an access token's hour.
  - **The device:** the data cache and queued writes were already
    sign-out-scoped (`cacheClear()`, `outboxPurgeUser` — queued writes
    are purged on an explicit sign-out and kept on a mere session
    expiry, [ADR-0022](../../decisions/0022-offline-model.md), #251);
    #114 makes the purge race-proof — a background write (the offline
    predownload, a stream's last value) that is in flight across the
    clear, or steps while the purge settles, is dropped, in every tab —
    and adds the service worker's image cache (avatars), dropped on
    sign-out so no cached bytes outlive the session on a shared device.
    Saved offline copies stay unreachable by key (user-scoped,
    `src/lib/offline-identity.ts`).
  - **Live streams and token refresh:** the browser's realtime socket
    holds its access token in callback mode (supabase-js wires its
    `accessToken` into realtime); the 25 s heartbeat re-pulls it,
    refreshing near expiry and pushing the new token onto the open
    channel in place — no resubscribe, no re-snapshot storm.
- **Signup** creates a profile and no workspace (`handle_new_user`,
  `0023`). Preview is invite-only (ci-cd.md → Preview access setup).
- **Account deletion** (`deleteAccount`, `0145`, ADR-0033): a request,
  not a delete. Refused while you own a workspace shared with others
  ("transfer ownership first"), or are the only member of one that still
  holds cards. The request ends every session and removes push
  subscriptions; agent connections are refused. Signing in cancels it.
  After 30 days a daily job (`purge_deleted_accounts`) removes the
  account. What was added to shared workspaces stays under the person's
  name and photo.
- **Data export:** `GET /api/account/export`
  (`src/routes/api/account/export.ts`).

## Data

`auth.users` (Supabase Auth, including passkey credentials),
`accounts` (`display_name`, `has_passkey`, `avatar_url`, which mirrors
Auth metadata since `0086`), `account_deletions` (pending requests).

## Web surface

`/auth`, `/auth/confirm`, the passkey prompt after sign-in
(`PasskeyPrompt.tsx`, dismissible), `/home/:section` (passkeys, avatar,
name, agents, sign out of all devices, delete account).

## MCP surface

None for sign-in. MCP clients authenticate with OAuth and PKCE on the
consent page (see the MCP connections spec). `get_me` / `update_me`
cover the profile.

## Network & failure behaviour

Sign-in needs the network. Errors from providers or WebAuthn are mapped
to friendly text (`providerError`, `passkeyError`). Cancelling a passkey
ceremony isn't treated as an error. A refused link request (an invalid
address, a provider failure) surfaces in the form's own error area
through the router's submission record for the action.

> **Offline target ([ADR-0022](../../decisions/0022-offline-model.md)):**
> Signing in (any method) will stay online-only; sign-in is never
> queued. The other account actions here (passkey changes, sign-out,
> account deletion and export) aren't classified by the matrix yet.

## Telemetry

`user_signed_up`, once per new account, and `signed_in_with_passkey`. The others are in
[welcome and consent](./welcome-and-consent.md#events).

## Known gaps

- **Cross-device iCloud Keychain** isn't offered natively on iOS
  (audit A-24, card #35).
- **The guard of page addresses checks that a cookie is there, not that it is valid.** Every read
  and write behind it checks the session itself (see Session verification).
