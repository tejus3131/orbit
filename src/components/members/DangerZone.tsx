// Deleting the workspace (X4), the one irreversible act here: owners only,
// confirmed by typing its name.
import { revalidate, useNavigate } from '@solidjs/router';

import { deleteWorkspace } from '../../lib/workspaces';
import { askFirst } from '../../lib/confirm';
import { useOffline } from '../../lib/use-offline';
import { Button } from '../ui/Button';
import { SettingsSection } from './SettingsSection';

export function DangerZone(props: { workspaceId: string; workspaceName: string }) {
  const navigate = useNavigate();
  const offline = useOffline();

  const remove = async () => {
    await deleteWorkspace(props.workspaceId);
    revalidate('workspaces');
    revalidate('boards');
    navigate('/home');
  };

  return (
    <SettingsSection
      title="Delete workspace"
      hint="Removes every board, card, comment, team and invite, for everyone."
    >
      <Button
        variant="danger"
        disabled={offline()}
        onClick={() =>
          askFirst({
            title: `Delete ${props.workspaceName}?`,
            body: "This can't be undone.",
            note: 'It is refused while any board still holds cards or chat: retire those boards first.',
            typed: props.workspaceName,
            action: 'Delete workspace',
            run: remove,
          })
        }
      >
        Delete this workspace…
      </Button>
    </SettingsSection>
  );
}
