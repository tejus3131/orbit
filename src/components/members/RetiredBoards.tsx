// The retired boards (#268): read-only, off the dashboard, one Revive per
// row for owners and admins.
import { For, Show, createSignal } from 'solid-js';

import { reviveBoard } from '../../lib/boards';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';
import { errorMessage } from '../../lib/error-message';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import { Button } from '../ui/Button';
import { SettingsSection } from './SettingsSection';

export function RetiredBoards(props: {
  boards: { id: string; name: string; retired_at: string }[];
  /** Revive is the retire right (#268): ws owners/admins. */
  admin: boolean;
  /** Relay the revive so open workspace surfaces move it back in one frame. */
  onRelay: (payload: WorkspaceOpPayload) => void;
}) {
  const offline = useOffline();
  const [reviving, setReviving] = createSignal<string | null>(null);

  const revive = async (board: { id: string; name: string }) => {
    if (reviving()) return;
    setReviving(board.id);
    try {
      await reviveBoard(board.id);
      showToast({ message: `“${board.name}” is back, with everything it kept.` });
      props.onRelay({ kind: 'board-revived', boardId: board.id, name: board.name });
    } catch (cause) {
      showToast({ message: errorMessage(cause, 'Could not revive that board'), tone: 'danger' });
    }
    setReviving(null);
  };

  return (
    <Show when={props.boards.length > 0}>
      <SettingsSection
        title="Retired boards"
        hint="Read-only and off Home. Links still open them; reviving puts one back."
      >
        <ul class="divide-y divide-orb-line">
          <For each={props.boards}>
            {(board) => (
              <li class="flex items-center justify-between gap-orb-3 py-orb-2 text-orb-md">
                <span class="min-w-0 truncate">
                  {board.name}
                  <span class="ml-2 text-orb-sm text-orb-text-2">
                    retired{' '}
                    {new Date(board.retired_at).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </span>
                </span>
                <Show when={props.admin}>
                  <Button
                    variant="secondary"
                    size="sm"
                    busy={reviving() === board.id}
                    disabled={offline()}
                    onClick={() => void revive(board)}
                  >
                    {reviving() === board.id ? 'Reviving…' : 'Revive'}
                  </Button>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </SettingsSection>
    </Show>
  );
}
