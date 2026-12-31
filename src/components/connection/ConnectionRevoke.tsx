// Revoking a connection: what it means, and the button that asks first.
// The op and its busy flag stay with the route.
import { askFirst } from '../../lib/confirm';
import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';

export function ConnectionRevoke(props: { busy: boolean; offline: boolean; onRevoke: () => void }) {
  // L5 rule 7 (card #118): the revoke section sits in its own panel
  // boundary.
  return (
    <PanelBoundary name="revoke" route="connection">
      <div class="mt-orb-6 border-t border-orb-line pt-orb-4 text-orb-md">
        <h2 class="mb-orb-1 text-orb-base font-semibold">Revoke connection</h2>
        <p class="mb-orb-3 text-orb-text-2">
          Revoking signs the agent out immediately. To keep using it, you'll need to reconnect the
          MCP client through the sign-in flow and grant access again.
        </p>
        <Button
          variant="secondary"
          busy={props.busy}
          disabled={props.offline}
          onClick={() =>
            askFirst({
              title: 'Revoke this connection?',
              body: 'The agent is signed out at once and can no longer read or change anything.',
              note: 'To use it again, connect it again and allow it.',
              action: 'Revoke connection',
              run: () => props.onRevoke(),
            })
          }
        >
          {props.busy ? 'Revoking…' : 'Revoke this connection…'}
        </Button>
        <OfflineNote />
      </div>
    </PanelBoundary>
  );
}
