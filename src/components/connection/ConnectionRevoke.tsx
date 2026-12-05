// Extracted from the connection route (card #137): the revoke section —
// the warning that revoking means reconnecting the client, and the
// two-step confirm. Render-only: the revoke op and its busy flag stay
// with the route (props in, events out); the confirm step is local UI
// state.
import { Show, createSignal } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';

export function ConnectionRevoke(props: { busy: boolean; offline: boolean; onRevoke: () => void }) {
  const [confirmRevoke, setConfirmRevoke] = createSignal(false);
  // L5 rule 7 (card #118): the revoke section sits in its own panel
  // boundary.
  return (
    <PanelBoundary name="revoke" route="connection">
      <div class="mt-8 border-t border-neutral-200 pt-5 dark:border-neutral-800">
        <p class="mb-2 text-sm font-medium">Revoke connection</p>
        <p class="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
          Revoking signs the agent out immediately. To keep using it, you'll need to reconnect the
          MCP client through the sign-in flow and grant access again.
        </p>
        <Show
          when={!confirmRevoke()}
          fallback={
            <>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  disabled={props.busy || props.offline}
                  onClick={props.onRevoke}
                  class="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                >
                  {props.busy ? 'Revoking…' : 'Yes, revoke it'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRevoke(false)}
                  class="rounded-xl border border-neutral-300 px-4 py-2 text-sm font-medium dark:border-neutral-700"
                >
                  Keep it
                </button>
              </div>
              <Show when={props.offline}>
                <p role="status" class="mt-2 text-xs text-amber-600 dark:text-amber-400">
                  You're offline — revoking needs a connection and can't be queued. The agent keeps
                  its access until you revoke it.
                </p>
              </Show>
            </>
          }
        >
          <button
            type="button"
            disabled={props.offline}
            onClick={() => setConfirmRevoke(true)}
            class="rounded-xl border border-red-300 px-4 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
          >
            Revoke this connection
          </button>
          <OfflineNote />
        </Show>
      </div>
    </PanelBoundary>
  );
}
