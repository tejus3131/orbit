// A deactivated team: old @mentions still resolve here, nothing else works,
// and a workspace admin can reinstate it.
import { Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/States';
import { useOffline } from '../../lib/use-offline';

export function DecommissionedBanner(props: { isAdmin: () => boolean; onReinstate: () => void }) {
  const offline = useOffline();
  return (
    <PanelBoundary name="decommissioned" route="team">
      <EmptyState
        icon="users"
        title="This team is deactivated"
        body="Old mentions still name it, but it has no members and gives no access. Reinstating brings the name back; add people and access again."
        action={
          <Show when={props.isAdmin()}>
            <Button variant="secondary" disabled={offline()} onClick={() => props.onReinstate()}>
              Reinstate team
            </Button>
          </Show>
        }
      />
    </PanelBoundary>
  );
}
