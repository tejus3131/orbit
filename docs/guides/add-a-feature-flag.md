# Add a feature flag

**Type:** Guide
**Status:** Active
**Owner:** Tejus Gupta
**Created:** 2026-12-01
**Last verified:** 2026-12-31
**Describes:** current
**Purpose:** The steps for registering, reading, testing, and retiring a PostHog-backed feature flag, using the flag runtime in `src/lib/flags/`.

The contract and the reasons for it are in
[feature-flags-and-ui-playground.md](../standards/feature-flags-and-ui-playground.md)
(ADR-17). Governance (who can change a production flag, required
metadata, lifecycle) is in [posthog.md](../runbooks/posthog.md) → Flag governance.
This guide is the mechanics.

**Current state:** the registry is **empty** (`FLAGS = {}` in
`src/lib/flags/registry.ts`) and no component reads a flag yet. The first
flag you add is also the first real consumer of the runtime, so check
every step end to end. Defaults for settings are flags too, but work
differently: see "A default for a setting" below.

**Don't use a flag for the playground.** Its access is gated by
environment (`VITE_APP_ENV`, `src/routes/playground/guard.ts`):
production always returns 404. Also don't use a flag as the only control
for anything to do with security, data integrity, or incidents. A remote
flag is only as fast as its evaluation path (feature-flags doc →
Defaults).

---

## How the runtime works

| File                          | Role                                                                                                                                                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/flags/registry.ts`   | `FLAGS`: the typed registry, the single source of truth. Types `FlagKey`, `FlagValue<K>`                                                                                                                                    |
| `src/lib/flags/provider.ts`   | `posthogEvaluateFlags`: POSTs `/flags?v=2` with the project token, the user UUID as `distinct_id`, and `orbit_workspace_id` as a transient person property. 2.5 s timeout. No SDK on the server                             |
| `src/lib/flags/evaluate.ts`   | `resolveFlagDef` / `evaluateAllFlags`: validate raw values against the registry. Missing value → fallback. Unknown variant → fallback plus one bounded warning. Workspace-scoped flag without verified workspace → fallback |
| `src/lib/flags/snapshot.ts`   | `getFlagSnapshot` (a request-scoped `query`): resolves the user, **verifies** the `ob_ws` workspace cookie against `workspace_members`, evaluates once. `flagValue(snapshot, key)` and `useFlags()` are the only read API   |
| `src/lib/flags/client.ts`     | Browser lifecycle on the shared posthog-js instance (`telemetryRuntime()`): identify, set or reset the workspace override, reset on sign-out                                                                                |
| `src/components/FlagSync.tsx` | Mounted once in `src/App.tsx`. Drives `syncFlagClient` and re-evaluates the snapshot when the user or workspace changes                                                                                                     |

Failure posture: no `POSTHOG_HOST`/`POSTHOG_KEY` (local dev, PR builds),
anonymous requests, provider errors, and quota limiting all resolve
**every** flag to its declared fallback. The app has to be fully usable
on fallbacks.

## 1. Decide before writing code

- **Purpose:** release, operational, permission, or experiment. One per
  flag.
- **Scope:** `user` for personal UI, `workspace` for anything
  collaborative where teammates must see the same thing. Workspace rules
  in PostHog have to use exact `orbit_workspace_id` conditions at 100%
  rollout. A percentage rollout splits teammates.
- **Fallback:** release → existing UI (`control` / `false`). Permission →
  deny. Operational → the safe degraded path. Experiment → control.
- **Expiry and removal task:** a date for temporary flags, a reason for
  permanent ones. Create the removal card now (posthog.md rule 2).
- **Experiments** need a pre-registered metric and, for collaborative
  surfaces, Orbit-owned workspace assignment (the $0 rule forbids Group
  Analytics). Read the [data playbook](../product/data-playbook.md) first.

## 2. Register it

In `src/lib/flags/registry.ts`, in the same PR that reads it:

```ts
export const FLAGS = {
  'board-redesign': {
    kind: 'variant',
    variants: ['control', 'v2'],
    fallback: 'control',
    purpose: 'release',
    scope: 'workspace',
    owner: 'Tejus Gupta',
    expiry: '2027-03-01 — remove the control branch after 4 weeks at 100%',
    rollback: 'Serves the existing board route (control).',
  },
} as const satisfies Record<string, FlagDef>;
```

Boolean flags use `kind: 'boolean'` and a boolean `fallback`. Renaming a
key or a variant is a migration: add the new one, move the readers, then
remove the old one.

## 3. Create it in PostHog (maintainer)

One project serves both environments (posthog.md → Environments). Create
the flag with the **same key**, and copy the metadata into its
description. Target preview first, using `app_environment` / exact UUIDs.
A registered key that doesn't exist in PostHog resolves to its fallback,
with a warning in Workers Logs.

## 4. Read it

In render code, as a memo over the shared query. Don't call it per
component instance in a loop:

```tsx
import { flagValue, useFlags } from '../lib/flags/snapshot';

const flags = useFlags();
const variant = () => flagValue(flags(), 'board-redesign'); // 'control' | 'v2', typed
```

At a server boundary (a route guard, or a server fn whose behaviour
changes): `flagValue(await getFlagSnapshot(), 'board-redesign')`.

Rules from the contract:

- **Branch at the route or surface boundary** so SSR renders the chosen
  experience. SSR and hydration share the serialized snapshot, so there's
  no variant flash. Load large variants with `lazy`.
- While the snapshot is pending, `flagValue` serves the registry
  fallback. Design for that first frame.
- **Flags never replace authorization.** A permission flag that unlocks
  a server behaviour is checked in the server fn too, and RLS still
  decides.
- Components never import posthog-js or write a PostHog key name. Only
  `src/lib/flags/*` does.
- No PII in conditions or properties. The distinct ID is the user UUID.

## 5. Test it

Extend `src/lib/flags/flags.test.tsx` (it runs without network calls):

- every value and the fallback path (missing raw, unknown variant, and
  for `scope: 'workspace'`, no verified workspace)
- the consuming surface in both states, with values injected
  deterministically (no PostHog fetch in tests)
- SSR and hydration pick the same variant

Then `pnpm preflight`.

## 6. Roll out and retire

1. Preview first: exact UUID targeting, check both variants and the
   fallback by disconnecting PostHog (unset keys locally).
2. Production: ramp per scope rules (user-scoped can use a percentage,
   workspace-scoped uses exact IDs at 100%).
3. At 100% and past the observation window: delete the losing branch,
   remove the registry entry, archive the flag in PostHog, close the
   removal card. Update posthog.md → "Current flags" in the same PR.

## A default for a setting

A setting's default can be switched without a release, or tried on some people.
What someone chose themselves always wins; a default only fills in for people
who never chose. The server asks PostHog once an hour per account and keeps the
answer in `setting_defaults`, so pages never wait for a flag.

1. In the database, let the setting be null, where null means "never chose", and
   read it through `given_default()` (`0174_setting_defaults.sql` shows how).
2. Add it to `DEFAULT_FLAGS` in `src/lib/setting-defaults.ts` with its flag name
   (`default-…`) and the value built in.
3. Create the flag in PostHog with the variants `control` (the built-in value),
   `on` and `off`. For everyone: one variant at 100%. For an experiment: split
   them, and use the flag as the experiment's flag.
4. To stop, **turn the flag off, don't delete it.** Off takes the default back
   within the hour. A deleted flag looks the same as an outage, so people keep
   what they were given.

The browser reports which default a person got (`$feature_flag_called`) once
they allowed tracking, and `setting_changed` when they choose for themselves.
With today's number of people an experiment only shows very large differences.

## Checklist

- [ ] Purpose, scope, fallback, owner, expiry, rollback decided; removal card created
- [ ] Registry entry in the PR that consumes it (typed `kind`, `variants`/`fallback`)
- [ ] PostHog flag created with the same key and metadata (maintainer)
- [ ] Read only via `useFlags()` + `flagValue()` / `getFlagSnapshot()`; branch at the surface boundary
- [ ] Server-side check too if the server's behaviour changes; RLS unchanged
- [ ] Tests for every state + fallback, no network; `pnpm preflight` green
- [ ] posthog.md "Current flags" updated
- [ ] Retirement planned: branch deleted, registry cleaned, flag archived
