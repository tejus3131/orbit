// Extracted from the members route (card #137): the owners' danger zone
// — the typed bulk-board purge (0070) and the workspace delete. A panel
// is its own module so the route stays a wiring file (L5 rule 6).
import { revalidate, useNavigate } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { deleteWorkspace, purgeAllBoards, type WorkspaceRole } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';

export function DangerZone(props: {
  workspaceId: string;
  workspaceName: string;
  boardCount: number;
  myRole: WorkspaceRole | null;
  onError: (message: string | null) => void;
  /** The purge landed — refresh the roster and the boards cache. */
  onBoardsPurged: () => Promise<unknown>;
}) {
  const navigate = useNavigate();
  // Purge and delete are irreversible server ops — offline they say
  // why, disabled. Nothing here is queueable.
  const offline = useOffline();
  // ── bulk purge: every board, one typed confirmation (0070). The
  // workspace itself stays — this is the "empty it out" path that makes
  // the final delete possible.
  const [purgePanel, setPurgePanel] = createSignal(false);
  const [purgeTyped, setPurgeTyped] = createSignal('');
  const [purging, setPurging] = createSignal(false);
  const [purgeNote, setPurgeNote] = createSignal<string | null>(null);
  const [confirmingDeleteWs, setConfirmingDeleteWs] = createSignal(false);
  const [deletingWs, setDeletingWs] = createSignal(false);

  const purgeWs = async () => {
    if (purging()) return;
    setPurging(true);
    props.onError(null);
    try {
      const result = await purgeAllBoards(props.workspaceId);
      setPurgeNote(
        `Purged ${result.boardsPurged} board${result.boardsPurged === 1 ? '' : 's'} and ${result.cardsDeleted} card${result.cardsDeleted === 1 ? '' : 's'} — permanently.`,
      );
      setPurgePanel(false);
      setPurgeTyped('');
      await props.onBoardsPurged();
    } catch (cause) {
      props.onError(errorMessage(cause, 'Could not purge the boards'));
    }
    setPurging(false);
  };

  const deleteWs = async () => {
    if (deletingWs()) return;
    setDeletingWs(true);
    props.onError(null);
    try {
      await deleteWorkspace(props.workspaceId);
      revalidate('workspaces');
      revalidate('boards');
      navigate('/');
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
          — for everyone. <OfflineNote />
        </p>
        <Show when={purgeNote()}>
          <p class="mt-2 text-xs text-neutral-500 dark:text-neutral-400">{purgeNote()}</p>
        </Show>
        <Show
          when={!purgePanel()}
          fallback={
            <div class="mt-2 rounded-xl border border-red-200 bg-red-50/60 p-3 dark:border-red-900 dark:bg-red-950/30">
              <p class="text-xs text-red-700 dark:text-red-300">
                Type <span class="font-mono font-semibold">{props.workspaceName}</span> to
                permanently delete every board in this workspace and all their cards. The workspace
                itself stays.
              </p>
              <input
                class="mt-2 w-44 rounded-lg border border-red-200 bg-white px-2 py-1 text-xs outline-none dark:border-red-900 dark:bg-neutral-900"
                placeholder="Workspace name"
                value={purgeTyped()}
                onInput={(event) => setPurgeTyped(event.currentTarget.value)}
              />
              <div class="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  disabled={purging() || purgeTyped() !== props.workspaceName || offline()}
                  class="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                  onClick={() => void purgeWs()}
                >
                  {purging()
                    ? 'Purging…'
                    : `Purge all ${props.boardCount} board${props.boardCount === 1 ? '' : 's'}…`}
                </button>
                <button
                  type="button"
                  class="text-xs font-medium text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300"
                  onClick={() => {
                    setPurgePanel(false);
                    setPurgeTyped('');
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          }
        >
          <button
            type="button"
            disabled={offline()}
            class="mt-2 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950"
            onClick={() => {
              setPurgeNote(null);
              setPurgePanel(true);
            }}
          >
            Purge all boards…
          </button>
        </Show>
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
