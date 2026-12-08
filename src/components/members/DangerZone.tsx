// Extracted from the members route (card #137): the owners' danger zone
// — the workspace delete. The typed bulk-board purge (0070) left with
// #268: boards retire instead (nothing is deleted), so the only
// irreversible op left here is the workspace itself. A panel is its own
// module so the route stays a wiring file (L5 rule 6).
import { revalidate, useNavigate } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { deleteWorkspace, type WorkspaceRole } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';

export function DangerZone(props: {
  workspaceId: string;
  workspaceName: string;
  myRole: WorkspaceRole | null;
  onError: (message: string | null) => void;
}) {
  const navigate = useNavigate();
  // The workspace delete is an irreversible server op — offline it says
  // why, disabled. Nothing here is queueable.
  const offline = useOffline();
  const [confirmingDeleteWs, setConfirmingDeleteWs] = createSignal(false);
  const [deletingWs, setDeletingWs] = createSignal(false);

  const deleteWs = async () => {
    if (deletingWs()) return;
    setDeletingWs(true);
    props.onError(null);
    try {
      await deleteWorkspace(props.workspaceId);
      revalidate('workspaces');
      revalidate('boards');
      navigate('/home');
    } catch (cause) {
      props.onError(errorMessage(cause, 'Could not delete the workspace'));
      setDeletingWs(false);
    }
  };

  return (
    <Show when={props.myRole === 'owner'}>
      <section class="mt-8 border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-red-500">Danger zone</h2>
        <p class="mt-1 text-xs text-neutral-400">
          Deleting removes the workspace and every board, card, comment, team, and invite inside it
          — for everyone. It refuses while any board still holds cards or chat; retire those first
          (a retired board keeps everything). <OfflineNote />
        </p>
        <Show
          when={confirmingDeleteWs()}
          fallback={
            <button
              type="button"
              disabled={offline()}
              class="mt-2 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950"
              onClick={() => setConfirmingDeleteWs(true)}
            >
              Delete this workspace…
            </button>
          }
        >
          <span class="mt-2 flex items-center gap-2">
            <button
              type="button"
              disabled={deletingWs() || offline()}
              class="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              onClick={() => void deleteWs()}
            >
              {deletingWs() ? 'Deleting…' : 'Really delete everything?'}
            </button>
            <button
              type="button"
              class="text-xs font-medium text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300"
              onClick={() => setConfirmingDeleteWs(false)}
            >
              Cancel
            </button>
          </span>
        </Show>
      </section>
    </Show>
  );
}
