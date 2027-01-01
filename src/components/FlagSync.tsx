// The flag runtime's sync component: keeps the posthog-js identity and
// the workspace person-property override in step with the app (the flag
// contract's override lifecycle), and refreshes the server snapshot so
// `flag()` re-reads against the new context. Mirrors ThemeSync's shape:
// a client-only null renderer mounted once in App.
import { revalidate } from '@solidjs/router';
import { createEffect, createMemo, onSettled } from 'solid-js';

import type { MeProfile } from '../lib/auth';
import { nameToSend } from '../lib/consent-rules';
import { startUnhandledErrorReporting } from '../lib/errors/report';
import { syncFlagClient, type FlagSyncState } from '../lib/flags/client';
import { FLAG_COUNT } from '../lib/flags/registry';
import { DEFAULT_FLAGS, variantOf, type SettingKey } from '../lib/setting-defaults';
import {
  setAuthStateForTelemetry,
  startTelemetry,
  telemetryRuntime,
  track,
} from '../lib/telemetry';
import { getMyWorkspaces, type MyWorkspace } from '../lib/workspaces';

const NEW_ACCOUNT_MS = 10 * 60_000;

/** Once per tab, also after a reload. */
function firstTime(what: string): boolean {
  try {
    if (sessionStorage.getItem(what)) return false;
    sessionStorage.setItem(what, '1');
  } catch {
    // blocked storage: counted again on a reload
  }
  return true;
}

/** The account analytics may name: only one that said yes (ADR-0044). A profile
 *  saved by an older version does not know, and the browser's answer decides. */
const linkedTo = (me: MeProfile | null): string | null =>
  me && (!me.consent || me.consent.tracking === true) ? me.id : null;

export function FlagSync(props: { me: () => MeProfile | null }) {
  // The same request-scoped query the frame reads — no extra
  // fetch, and the workspace list is already serialized for hydration.
  // #251 — this is PUBLIC CHROME, mounted for the no-cookie visitor on
  // /auth and every public page, and the query refuses that visitor
  // positively now. The flag context for an anonymous visitor is
  // honestly "no workspace" (the switcher renders its empty face the
  // same way), so the anonymous visitor never reads the query HERE —
  // reading it would serialize the errored query into the page, and
  // the browser logs the hydrated rejection on every public load.
  // A client that BELIEVES it is signed in (a session that died
  // mid-use) still reads; the refusal surfaces through the async-aware
  // app boundary above, which carries the user to sign-in.
  // #251 — the anonymous visitor never reads the query at all: that
  // gate (not any catch) is what keeps a public page's payload clean —
  // an SSR read of the refused query would serialize the error into
  // the page, and the browser logs the hydrated rejection on every
  // public load. A mid-use dead session (me() still truthy from the
  // client's cache) reads like before: the query hands back a promise
  // that later rejects, and a sync try/catch around the call could
  // never see that (the promise is returned, not thrown). The
  // rejection surfaces through the async-aware app boundary above
  // (Errored), which is what carries the user to sign-in — the session
  // journeys pin that path end-to-end.
  const workspaces = createMemo<MyWorkspace[]>(() => {
    if (!props.me()) return [];
    return getMyWorkspaces();
  });

  // The telemetry sinks (perf marks + cache counters → minute buckets)
  // start once per app load; FlagSync owns their teardown, and the
  // auth-state accessor rides the same identity lifecycle as the flags.
  onSettled(() => {
    setAuthStateForTelemetry(() => !!props.me());
    // null = no client runtime (dev, SSR): nothing to tear down.
    return startTelemetry() ?? undefined;
  });

  // The unhandled error/rejection sinks (card #122) — one sanitized $exception
  // per unhandled occurrence, sanitized. Same settle, same teardown
  // owner; a null runtime (dev, SSR) leaves nothing to tear down.
  onSettled(() => startUnhandledErrorReporting() ?? undefined);

  const state = (): FlagSyncState => ({
    userId: linkedTo(props.me()),
    name: nameToSend(props.me()),
    workspaceId: workspaces().find((w) => w.current)?.id ?? null,
  });

  createEffect(
    () => state(),
    (next, prev) => {
      syncFlagClient(prev, next);
      telemetryRuntime()?.register({ workspace_id: next.workspaceId });
      // After the context changed, re-evaluate the snapshot on the
      // server (same identity + the new ob_ws cookie) so `flag()` reads
      // fresh values. Skipped on the hydration run — the SSR render
      // already resolved this exact state.
      if (
        prev !== undefined &&
        (prev.userId !== next.userId || prev.workspaceId !== next.workspaceId) &&
        // No-op while the registry is empty — there is no flag whose
        // value could have changed, so don't pay a server round-trip.
        // Self-heals: the first registered flag arms this path again.
        // FLAG_COUNT (not the FLAGS map) so the entry chunk never
        // materializes the def objects for a key count (the registry's
        // budget note).
        FLAG_COUNT > 0
      ) {
        revalidate('flags');
      }
    },
  );

  // After the identity above, so both belong to the person.
  createEffect(
    () => props.me(),
    (me) => {
      if (!me) return;
      if (Date.now() - Date.parse(me.created_at) < NEW_ACCOUNT_MS && firstTime('orb-signed-up'))
        track('user_signed_up', {});
      // Who got which default: what an experiment compares.
      for (const [key, value] of Object.entries(me.given_defaults ?? {})) {
        const { flag } = DEFAULT_FLAGS[key as SettingKey];
        const variant = variantOf(key as SettingKey, value);
        if (!firstTime(`orb-default:${flag}:${variant}`)) continue;
        telemetryRuntime()?.capture('$feature_flag_called', {
          $feature_flag: flag,
          $feature_flag_response: variant,
          [`$feature/${flag}`]: variant,
        });
      }
    },
  );

  return null;
}
