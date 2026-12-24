// Extracted from the connection route (card #137): the permission
// section — the same org → entity → action picker the consent flow
// uses, dimmed while offline (nothing on this page queues; #255).
// Render-only: the selection and its debounced save stay with the
// route (props in, events out).
import { PanelBoundary } from '../PanelBoundary';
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
  // L5 rule 7 (card #118): the picker sits in its own panel boundary.
  return (
    <PanelBoundary name="permissions" route="connection">
      <div class="mt-orb-5">
        <h2 class="mb-orb-2 text-orb-lg font-semibold">What this connection can do</h2>
        <p class="mb-orb-3 text-orb-sm text-orb-text-2">
          Removing a permission works at once. To use a new one, the agent has to reconnect.
        </p>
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
    </PanelBoundary>
  );
}
