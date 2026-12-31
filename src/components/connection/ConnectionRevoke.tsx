// Extracted from the connection route (card #137): the revoke section —
// the warning that revoking means reconnecting the client, and the
// two-step confirm. Render-only: the revoke op and its busy flag stay
// with the route (props in, events out); the confirm step is local UI
// state.
import { Show, createSignal } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';

export function ConnectionRevoke(props: { busy: boolean; offline: boolean; onRevoke: () => void }) {
  const [confirmRevoke, setConfirmRevoke] = createSignal(false);
  // L5 rule 7 (card #118): the revoke section sits in its own panel
  // boundary.
  return (
    <PanelBoundary name="revoke" route="connection">
      <div class="mt-orb-6 border-t border-orb-line pt-orb-4 text-orb-md">
        <h2 class="mb-orb-1 text-orb-lg font-semibold">Revoke connection</h2>
        <p class="mb-orb-3 text-orb-text-2">
          Revoking signs the agent out immediately. To keep using it, you'll need to reconnect the
          MCP client through the sign-in flow and grant access again.
        </p>
        <Show
          when={!confirmRevoke()}
          fallback={
            <>
              <div class="flex items-center gap-orb-2">
                <Button
                  variant="danger"
                  busy={props.busy}
                  disabled={props.offline}
                  onClick={() => props.onRevoke()}
                >
                  {props.busy ? 'Revoking…' : 'Yes, revoke it'}
                </Button>
                <Button variant="secondary" onClick={() => setConfirmRevoke(false)}>
                  Keep it
                </Button>
              </div>
              <Show when={props.offline}>
                <p role="status" class="mt-orb-2 text-orb-sm text-orb-text-2">
                  You're offline — revoking needs a connection and can't be queued. The agent keeps
                  its access until you revoke it.
                </p>
              </Show>
            </>
          }
        >
          <Button
            variant="secondary"
            disabled={props.offline}
            onClick={() => setConfirmRevoke(true)}
          >
            Revoke this connection
          </Button>
          <OfflineNote />
        </Show>
      </div>
    </PanelBoundary>
  );
}
