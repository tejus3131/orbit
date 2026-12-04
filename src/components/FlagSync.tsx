// The flag runtime's sync component: keeps the posthog-js identity and
// the workspace person-property override in step with the app (the flag
// contract's override lifecycle), and refreshes the server snapshot so
// `flag()` re-reads against the new context. Mirrors ThemeSync's shape:
// a client-only null renderer mounted once in App.
import { revalidate } from '@solidjs/router';
import { createEffect, createMemo, onSettled } from 'solid-js';

import type { MeProfile } from '../lib/auth';
import { isAuthRequired } from '../lib/auth-required';
import { startUnhandledErrorReporting } from '../lib/errors/report';
import { syncFlagClient, type FlagSyncState } from '../lib/flags/client';
import { FLAGS } from '../lib/flags/registry';
import { setAuthStateForTelemetry, startTelemetry } from '../lib/telemetry';
import { getMyWorkspaces, type MyWorkspace } from '../lib/workspaces';

export function FlagSync(props: { me: () => MeProfile | null }) {
  // The same request-scoped query WorkspaceSwitcher reads — no extra
  // fetch, and the workspace list is already serialized for hydration.
  // #251 — this is PUBLIC CHROME, mounted for the no-cookie visitor on
  // /sign-in and every public page, and the query refuses that visitor
  // positively now. The flag context for an anonymous visitor is
  // honestly "no workspace" (the switcher renders its empty face the
  // same way), so the refusal is swallowed HERE — an effect-phase
  // throw is not caught by the app boundary, and letting it escape
  // would log an AuthRequiredError on every public page load (and
  // report it through the unhandled-error sink). A client that
  // BELIEVES it is signed in never reaches this catch with a
  // refusal... it revalidates through the same query its dashboard
  // reads, whose refusal the dashboard's own boundary answers.
  // Anything that is not the refusal still propagates.
  const workspaces = createMemo<MyWorkspace[]>(() => {
    // #251 — the anonymous visitor never reads the query at all. The
    // gate, not the catch, is what keeps a public page's payload
    // clean: an SSR read of the refused query would serialize the
    // error into the page, and the browser logs the hydrated
    // rejection on every public load. Flag context for the anonymous
    // visitor is honestly "no workspace" — the same [] the switcher
    // shows. A mid-use dead session (me() still truthy from the
    // client's cache) falls through to the catch: quiet here, refused
    // loudly by the dashboard's own read.
    if (!props.me()) return [];
    try {
      return getMyWorkspaces();
    } catch (error) {
      if (isAuthRequired(error)) return [];
      throw error;
    }
  });

  // The telemetry sinks (perf marks + cache counters → minute buckets)
  // start once per app load; FlagSync owns their teardown, and the
  // auth-state accessor rides the same identity lifecycle as the flags.
  onSettled(() => {
    setAuthStateForTelemetry(() => !!props.me());
    // null = no client runtime (dev, SSR): nothing to tear down.
    return startTelemetry() ?? undefined;
  });

  // The unhandled error/rejection sinks (card #122) — one client_error
  // per unhandled occurrence, sanitized. Same settle, same teardown
  // owner; a null runtime (dev, SSR) leaves nothing to tear down.
  onSettled(() => startUnhandledErrorReporting() ?? undefined);

  const state = (): FlagSyncState => ({
    userId: props.me()?.id ?? null,
    workspaceId: workspaces().find((w) => w.current)?.id ?? null,
  });

  createEffect(
    () => state(),
    (next, prev) => {
      syncFlagClient(prev, next);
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
        Object.keys(FLAGS).length > 0
      ) {
        revalidate('flags');
      }
    },
  );

  return null;
}
