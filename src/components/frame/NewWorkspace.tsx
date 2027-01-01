import { useNavigate } from '@solidjs/router';

import { workspacePath } from '../../lib/nav/addresses';
import { CreateWorkspaceCard } from '../dashboard/CreateWorkspaceCard';
import { Dialog } from '../ui/Dialog';

export default function NewWorkspace(props: { onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <Dialog open title="New workspace" onClose={props.onClose}>
      <CreateWorkspaceCard
        plain
        onCreated={(id) => {
          props.onClose();
          navigate(workspacePath(id));
        }}
      />
    </Dialog>
  );
}
