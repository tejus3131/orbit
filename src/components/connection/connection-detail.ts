// Extracted from the connection route (card #137): the page's detail
// read and its live caps. The load pulls the connection and the
// workspace choices together and derives the permission selection; the
// membership watch re-reads the choices on every membership event and
// clamps the CURRENT selection to the new caps. This hook owns the
// `connection` and `workspaces` signals; the shared `selection` it
// derives and clamps stays with the route (the autosave writes it too).
// Pure code motion: the effects, the watch subscription and its
// adopt/cancel contract (#241) are exactly what they were when they
// lived in the route.
import { liveQuery, useNavigate } from '@solidjs/router';
import {
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
  type Accessor,
  type Setter,
} from 'solid-js';

import { cancellable, type CancellableStream } from '../../lib/cache';
import { listMyWorkspaceChoices, type WorkspaceChoice } from '../../lib/mcp-auth';
import {
  capFromChoice,
  capSelection,
  workspaceOpsToSelection,
  type PermissionSelection,
} from '../../lib/mcp-permissions';
import { getConnection } from '../../lib/tokens';
import { myMembershipWatch } from '../../lib/workspaces';

/** The connection page's own row shape (the query's own type). */
export type Connection = NonNullable<Awaited<ReturnType<typeof getConnection>>>;

export function createConnectionDetail(options: {
  tokenId: Accessor<string>;
  offline: Accessor<boolean>;
  /** The profile redirect when the token is gone (the route's navigate). */
  navigate: ReturnType<typeof useNavigate>;
  /** The shared selection: derived by the load, clamped by the caps. */
  selection: Accessor<PermissionSelection>;
  setSelection: Setter<PermissionSelection>;
  /** The connection name — the load feeds it from the saved detail. */
  setName: Setter<string>;
}) {
  const [connection, setConnection] = createSignal<Connection | null>(null);
  const [workspaces, setWorkspaces] = createSignal<WorkspaceChoice[]>([]);

  // #261 — the detail read is offline-wrapped (tokens.ts), so offline
  // the load serves the SAVED copy from the online visit; only a device
  // with nothing saved lands on the gate below. The verdict rides the
  // compute: the load re-runs by itself the moment the connection
  // returns. A failure stays quiet — the gate below owns the
  // nothing-saved story, this retry owns the reconnect.
  createEffect(
    () => [options.tokenId(), options.offline()] as const,
    ([tokenId]) => {
      void (async () => {
        try {
          const [detail, choices] = await Promise.all([
            getConnection(tokenId),
            listMyWorkspaceChoices(),
          ]);
          if (!detail) {
            options.navigate('/profile', { replace: true });
            return;
          }
          setConnection(detail);
          options.setName(detail.name);
          setWorkspaces(choices);
          // Legacy tokens (pre per-workspace permissions) convert on first
          // save; the picker starts from the flat grant applied everywhere.
          const legacyScope =
            detail.workspace_ops === null
              ? (detail.legacy_workspace_scope ?? choices.map((ws) => ws.id))
              : null;
          options.setSelection(
            legacyScope
              ? // Legacy token: the flat grant (null = full power) applied to
                // each workspace it was scoped to. First save converts it.
                workspaceOpsToSelection(null, detail.legacy_allowed_ops ?? undefined, legacyScope)
              : workspaceOpsToSelection(detail.workspace_ops),
          );
        } catch {
          // Calm: offline arrivals are gated below; this only hits a
          // mid-load drop, and the reconnect re-run picks it back up.
        }
      })();
    },
  );

  // ── live caps ─────────────────────────────────────────────────────────
  // The picker's offerings depend on org-level facts that can change
  // under the page: my role in a workspace, the board-creation policy, a
  // membership appearing or vanishing. The same membership stream the
  // app-wide watcher feeds on drives this page: on every event the
  // choices re-read and the CURRENT selection is clamped to the new
  // caps, so a demotion takes admin actions out of the picker while the
  // page is open — not on the next reload.
  const wsWatch = liveQuery(myMembershipWatch, 'my-ws');
  // #241 — this page owns its watch subscription: leaving the route
  // cancels it (a raw for-await parks on the quiet channel forever).
  let owned: CancellableStream<'removed' | 'changed'> | null = null;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    owned?.cancel();
  });
  onSettled(() => {
    void (async () => {
      try {
        // The adopt point (#241): the route may leave while the query
        // resolves — nothing will ever pull that iterable; close it.
        const stream = cancellable(await wsWatch());
        if (disposed) {
          stream.cancel();
          return;
        }
        owned = stream;
        for await (const _event of stream) {
          const choices = await listMyWorkspaceChoices();
          setWorkspaces(choices);
          const caps = Object.fromEntries(choices.map((ws) => [ws.id, capFromChoice(ws)]));
          options.setSelection((current) => capSelection(current, caps));
        }
      } catch {
        // best effort — the next visit re-reads everything
      }
    })();
  });

  return { connection, workspaces };
}
