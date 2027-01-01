// Revoking a connection: what it means, and the button that asks first.
// The op and its busy flag stay with the route.
import { askFirst } from '../../lib/confirm';
import { PanelBoundary } from '../PanelBoundary';
import { Section } from '../profile/Section';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';

export function ConnectionRevoke(props: { busy: boolean; offline: boolean; onRevoke: () => void }) {
  // L5 rule 7 (card #118): the revoke section sits in its own panel
  // boundary.
  return (
    <PanelBoundary name="revoke" route="connection">
      <Section
        title="Revoke connection"
        hint={
          <>
            Revoking signs the agent out immediately. To keep using it, you'll need to reconnect the
            MCP client through the sign-in flow and grant access again.
          </>
        }
      >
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
      </Section>
    </PanelBoundary>
  );
}
