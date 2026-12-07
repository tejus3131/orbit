# ADR-0031: Passkey RP ID is the registrable domain on prod; preview and local keep their own

**Status:** Proposed · **Date:** 2026-12-07 · **RFC:** none (card #110 research output) · **Implementation:** not started (dashboard config + migration path needed)

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** target (the decision); the Verification section describes current · **Last verified:** 2026-12-07

## Context

Passkeys are the product's default sign-in for returning users
(`docs/runbooks/dev-setup.md`); the ceremony runs through Supabase Auth
WebAuthn (`registerPasskey` / `signInWithPasskey`, `src/lib/passkey.ts`).
Card #110 reports the concrete symptom: a passkey created on macOS is not
offered natively on iPhone Safari (Face ID) — the person gets the
"security key / scan QR" hybrid flow instead.

The WebAuthn **RP ID** decides which origins a credential is bound to and
how it travels. Supabase's `[auth.webauthn]` block (visible in
`supabase/config.toml:197-200` for local) carries `rp_id` and
`rp_origins`; on the hosted projects these are dashboard settings, not
repo files. The environments (ADR-0011..0013):

- **Prod:** worker `orbit` on a custom domain on the `tejusgupta.dev`
  Cloudflare zone — the research docs record it as
  `flowdeck.tejusgupta.dev` (`VITE_APP_URL`); the exact subdomain is
  dashboard config, not in the repo (cf. audit A-14 on the domain's
  spelling).
- **Preview:** worker `orbit-preview` on its own custom domain on the
  same zone, behind Cloudflare Access (ADR-0013), pointed at the preview
  Supabase project (ADR-0012).
- **Local:** the CLI stack on `localhost:3000` / `127.0.0.1:3000`
  (`rp_id = "localhost"` in `supabase/config.toml`).

The rule that matters: an RP ID must be the origin itself or a
**registrable suffix** of it. A credential is usable on any origin whose
registrable domain matches the RP ID — and on iOS, a passkey whose RP ID
is a full subdomain is synced by iCloud Keychain but is only offered
natively when the site matches it; a passkey whose RP ID is the
registrable domain is offered across every subdomain under it.

## Decision

On the **prod Supabase project**, `rp_id` is the registrable domain
**`tejusgupta.dev`**, with `rp_origins` listing the prod origin
(`flowdeck.tejusgupta.dev`) and, if cross-env sign-in is ever wanted, the
preview origin. On the **preview project**, `rp_id` stays the preview's
own full hostname — preview credentials never appear on prod origins,
and vice versa. **Local keeps `rp_id = "localhost"`** with its two loopback
origins, exactly as `supabase/config.toml` already has it.

No `/.well-known/webauthn` related-origins file is needed: every origin
lives on a subdomain of the RP ID, so the suffix rule is satisfied
natively in every browser. The file only matters when an origin is _not_
under the RP ID's registrable domain.

Changing the RP ID **orphans every existing passkey** — credentials are
cryptographically bound to their RP ID and cannot be re-parented. The
rollout therefore needs a migration path, owned by a follow-up card:

1. Flip `rp_id` on the prod project in the dashboard (the setting the
   `[auth.webauthn]` block mirrors locally).
2. Announce it: existing passkeys stop working; everyone signs in with an
   email link and re-enrolls once. With no custom SMTP configured
   (`docs/runbooks/capacity.md`), the 2 emails/hour built-in ceiling
   binds a re-enrollment burst — stagger the announcement.
3. The `profiles.has_passkey` flag is trigger-synced from
   `auth.webauthn_credentials`; after users re-enroll it heals itself.
   Stale flags (has_passkey=true, credential orphaned) surface through
   the existing `SecurityError` copy ("the passkey does not belong to
   this site") in `passkeyError`.

## Options considered

1. **RP ID = registrable domain `tejusgupta.dev` on prod (chosen).**
   Passkeys are offered natively on iPhone/Android across every subdomain
   of the zone, today's and future ones (an apex landing page, a docs
   subdomain). One identity per person, wherever the product is served.
   Cost: the one-time orphaning of existing passkeys (mitigated above),
   and a passkey enrolled on any subdomain of the zone is _offered_ on
   every other one — acceptable because the server (per-project
   credential DB) still decides, and preview is isolated (below).
2. **RP ID = the full hostname per environment.** No orphaning-free path
   to the fix either (the current prod RP ID is already a full subdomain),
   and it freezes the product to its current subdomain forever — renaming
   or adding a surface re-orphans passkeys. Rejected: the same migration
   cost for less flexibility.
3. **RP ID = registrable domain on both hosted projects.** One RP across
   preview and prod; Access-gated preview passkeys would be _offered_ on
   prod origins and fail server-side (separate Supabase projects,
   ADR-0012) with a confusing error. Rejected: test credentials leaking
   into prod's picker is worse than two enrollments.

## Consequences (good, bad, and what this rules out)

Good: the card #110 symptom — Mac-created passkeys falling back to the
QR hybrid flow on iPhone — is fixed at the protocol level, not with
ceremony options; passkeys survive future subdomain renames; Android
Chrome's password manager follows the same registrable-domain rule, so
one decision covers both platforms.

Bad: every existing prod passkey dies at the flip (one re-enrollment per
person, email-link sign-in in between, announced, rate-limit-aware).
Preview and prod need separate enrollments per device. The RP ID and
origins stay dashboard config — the repo can only document them and
mirror the local shape in `supabase/config.toml`.

Rules out: ever serving the app from a domain outside the
`tejusgupta.dev` zone under the same RP (that would need the
`.well-known/webauthn` file and a fresh ADR), and silently treating a
future third environment as "same RP as prod".

## Verification (how we'll know it's implemented: test, metric, query)

- Manual: the iPhone and Android checklist in PR #___ (the maintainer
  runs it — it needs real devices and the Access-gated preview).
- The prod project's Auth settings show `rp_id = tejusgupta.dev` and the
  prod origin in `rp_origins` (dashboard; not repo-verifiable — same
  class as ADR-0013).
- `supabase/config.toml` keeps `rp_id = "localhost"` for local; the
  hosted projects have no repo-visible counterpart, so this ADR is the
  record.
- Post-migration: `profiles.has_passkey` re-converges to true for
  re-enrolled users (trigger on `auth.webauthn_credentials`); the J0
  journey's Chromium virtual authenticator keeps passing against the
  local `localhost` RP.
