// Extracted from the connection route (card #137): the permission
// section — the same org → entity → action picker the consent flow
// uses, dimmed while offline (nothing on this page queues; #255).
// Render-only: the selection and its debounced save stay with the
// route (props in, events out).
import { PermissionPicker } from '../PermissionPicker';
import { OfflineNote } from '../OfflineNote';
import type { WorkspaceChoice } from '../../lib/mcp-auth';
import type { PermissionSelection } from '../../lib/mcp-permissions';

export function ConnectionPermissions(props: {
  offline: boolean;
  selection: PermissionSelection;
  workspaces: WorkspaceChoice[];
  onChange: (next: PermissionSelection) => void;
}) {
  return (
    <div class="mt-6">
      <p class="mb-2 text-sm font-medium">What this connection can do</p>
      <div
        aria-disabled={props.offline ? 'true' : undefined}
        class={{ 'pointer-events-none opacity-60': props.offline }}
      >
        <PermissionPicker
          selection={props.selection}
          workspaces={props.workspaces}
          onChange={props.onChange}
        />
      </div>
      <OfflineNote />
    </div>
  );
}
