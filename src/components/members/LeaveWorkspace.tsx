// Leaving (X1): say what stays and what goes, then go.
import { revalidate, useNavigate } from '@solidjs/router';

import { askFirst } from '../../lib/confirm';
import { leaveWorkspace } from '../../lib/workspaces';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';
import { Button } from '../ui/Button';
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

  const leave = () => {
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
      <Button
        variant="secondary"
        disabled={offline()}
        onClick={() =>
          askFirst({
            title: `Leave ${props.workspaceName}?`,
            body: 'You lose access to its boards, your team places and your card assignments. To come back you need a new invite.',
            note: 'Your cards, comments and messages stay, under your name.',
            action: 'Leave workspace',
            run: leave,
          })
        }
      >
        Leave workspace…
      </Button>
    </SettingsSection>
  );
}
