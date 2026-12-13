// Leaving (X1): say what stays and what goes, then go.
import { revalidate, useNavigate } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { leaveWorkspace } from '../../lib/workspaces';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { SettingsSection } from './SettingsSection';

export function LeaveWorkspace(props: {
  workspaceId: string;
  workspaceName: string;
  meId: string;
  /** Enqueue the member op through the page's engine + relay; a refusal
   *  reaches the failures tray. */
  onRunOp: (payload: WorkspaceOpPayload, send: () => Promise<unknown>) => void;
}) {
  const navigate = useNavigate();
  const offline = useOffline();
  const [asking, setAsking] = createSignal(false);

  const leave = () => {
    setAsking(false);
    const { workspaceId, workspaceName, meId } = props;
    props.onRunOp({ kind: 'member-removed', userId: meId }, async () => {
      await leaveWorkspace(workspaceId);
      showToast({ message: `You left ${workspaceName}` });
      revalidate('workspaces');
      revalidate('boards');
      navigate('/home');
    });
  };

  return (
    <SettingsSection title="Leave" hint="What you wrote stays. Your access goes.">
      <Button variant="secondary" disabled={offline()} onClick={() => setAsking(true)}>
        Leave workspace
      </Button>
      <Show when={asking()}>
        <Dialog
          open
          title={`Leave ${props.workspaceName}?`}
          onClose={() => setAsking(false)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button variant="danger" disabled={offline()} onClick={leave}>
                Leave
              </Button>
            </>
          }
        >
          <p>
            Your cards, comments and messages stay, under your name. You lose access to its boards,
            your team places and your card assignments.
          </p>
          <p class="mt-orb-2 text-orb-text-2">To come back you need a new invite.</p>
        </Dialog>
      </Show>
    </SettingsSection>
  );
}
